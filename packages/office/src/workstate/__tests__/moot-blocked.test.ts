import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openStore } from "#/store/open.js";
import type { Store, WorkItem } from "#/store/types.js";
import { closeMootBlocked, whyMoot } from "#/workstate/moot-blocked.js";

const PR = "github.com/acme-example/shop#9";
const ON_PR = { type: "pr", ref: PR };
const ON_TICKET = { type: "ticket", ref: "ACME-1" };

let store: Store;
let lines: string[];
const logger = { info: (m: string) => void lines.push(m) };

beforeEach(async () => {
  store = await openStore("sqlite::memory:");
  lines = [];
});

afterEach(async () => {
  await store.close();
});

const ticket = (status: string, key = "ACME-1") =>
  store.upsertSubject("ticket", key, { key, title: "Checkout", labels: [], status });

const pr = (state: string, ticketKey: string | undefined = "ACME-1") =>
  store.upsertSubject("pr", PR, { state, ...(ticketKey ? { ticket: ticketKey } : {}) });

async function blocked(
  kind: string,
  subject: { type: string; ref: string },
  person = "sam",
  status: "blocked" | "waiting" = "blocked",
) {
  const item = await store.enqueue({
    person,
    kind,
    title: `${kind}: x`,
    trigger: "agent",
    subject,
  });

  return store.updateItem(item.id, { status });
}

const statusOf = async (item: WorkItem) => (await store.getItem(item.id))?.status;
const journal = async (item: WorkItem) => (await store.readJournal(item.id)).map((j) => j.text);

describe("whyMoot", () => {
  it("is the ticket's close for work on a ticket", async () => {
    const item = await blocked("assigned", ON_TICKET);
    expect(await whyMoot(store, item)).toBeUndefined();
    await ticket("review");
    expect(await whyMoot(store, item)).toBeUndefined();
    await ticket("done");
    expect(await whyMoot(store, item)).toBe("ACME-1 was closed as done");
    await ticket("canceled");
    expect(await whyMoot(store, item)).toBe("ACME-1 was canceled");
  });

  it("is the pull request's merge or close for work on it, while its ticket is not blocked", async () => {
    const item = await blocked("ci_failed", ON_PR);
    expect(await whyMoot(store, item)).toBeUndefined();
    await ticket("active");
    await pr("open");
    expect(await whyMoot(store, item)).toBeUndefined();
    await pr("merged");
    expect(await whyMoot(store, item)).toBe(`pull request ${PR} was merged`);
    await pr("closed");
    expect(await whyMoot(store, item)).toBe(`pull request ${PR} was closed without merging`);
    await pr("merged", undefined);
    expect(await whyMoot(store, item)).toBe(`pull request ${PR} was merged`);
  });

  it("keeps work on a merged pull request whose ticket is blocked, until the ticket closes", async () => {
    const item = await blocked("ci_failed", ON_PR);
    await pr("merged");
    await ticket("blocked");
    expect(await whyMoot(store, item)).toBeUndefined();
    await ticket("done");
    expect(await whyMoot(store, item)).toBe(
      `pull request ${PR} was merged and ACME-1 was closed as done`,
    );
  });

  it("keeps work that reacts to the merge until the ticket closes", async () => {
    const item = await blocked("merge_checks_failed", ON_PR);
    await pr("merged");
    await ticket("active");
    expect(await whyMoot(store, item)).toBeUndefined();
    await ticket("canceled");
    expect(await whyMoot(store, item)).toBe(
      `pull request ${PR} was merged and ACME-1 was canceled`,
    );
  });

  it("keeps work on an open pull request whose ticket is done, and ends it when the ticket is canceled", async () => {
    const item = await blocked("ci_failed", ON_PR);
    await pr("open");
    await ticket("done");
    expect(await whyMoot(store, item)).toBeUndefined();
    await ticket("canceled");
    expect(await whyMoot(store, item)).toBe("ACME-1 was canceled");
  });

  it("never finds work on a document, a conversation or no subject moot", async () => {
    await ticket("done");
    for (const subject of [
      { type: "doc", ref: "ACME-1" },
      { type: "chat", ref: "C1:1" },
    ]) {
      expect(await whyMoot(store, await blocked("doc_feedback", subject))).toBeUndefined();
    }

    const bare = await store.enqueue({ person: "sam", kind: "task", title: "x", trigger: "agent" });
    expect(await whyMoot(store, bare)).toBeUndefined();
  });
});

describe("closeMootBlocked", () => {
  it("cancels anyone's blocked items on a closed subject, with a journal line and a log line", async () => {
    await ticket("done");
    await pr("merged");
    const own = await blocked("assigned", ON_TICKET);
    const pm = await blocked("unblock", ON_TICKET, "pia");
    const onPr = await blocked("ci_failed", ON_PR);
    const open = await blocked("assigned", { type: "ticket", ref: "ACME-2" });
    await ticket("active", "ACME-2");
    const queued = await store.enqueue({
      person: "sam",
      kind: "assigned",
      title: "x",
      trigger: "agent",
      subject: ON_TICKET,
    });

    const closed = await closeMootBlocked({ store, logger });
    expect(closed.toSorted()).toEqual([own.id, pm.id, onPr.id].toSorted());
    for (const item of [own, pm, onPr]) {
      expect(await statusOf(item)).toBe("canceled");
    }

    expect(await journal(own)).toEqual([
      "Closed: ACME-1 was closed as done, so this blocked work is moot.",
    ]);

    expect(await journal(onPr)).toEqual([
      `Closed: pull request ${PR} was merged and ACME-1 was closed as done, so this blocked work is moot.`,
    ]);

    expect(await statusOf(open)).toBe("blocked");
    expect(await statusOf(queued)).toBe("queued");
    expect(lines).toContain(`closed blocked work item ${pm.id} for pia: ACME-1 was closed as done`);
    expect(await closeMootBlocked({ store, logger })).toEqual([]);
  });

  it("looks only at the items `about` names, and says how it found them", async () => {
    await ticket("canceled");
    const a = await blocked("assigned", ON_TICKET);
    const b = await blocked("ticket_comment", ON_TICKET);
    const closed = await closeMootBlocked(
      { store, logger },
      { about: async (i) => i.id === a.id, found: "The board sweep found it." },
    );

    expect(closed).toEqual([a.id]);
    expect(await journal(a)).toEqual([
      "Closed: ACME-1 was canceled, so this blocked work is moot. The board sweep found it.",
    ]);

    expect(await statusOf(b)).toBe("blocked");
  });

  it("closes waiting items with `status: waiting`, leaving blocked ones to the default", async () => {
    await ticket("review");
    await pr("merged");
    const waiting = await blocked("review_feedback", ON_PR, "sam", "waiting");
    const stuck = await blocked("ci_failed", ON_PR);
    const open = await blocked(
      "review_feedback",
      { type: "ticket", ref: "ACME-1" },
      "sam",
      "waiting",
    );

    const closed = await closeMootBlocked(
      { store, logger },
      { status: "waiting", found: "The board sweep found it." },
    );

    expect(closed).toEqual([waiting.id]);
    expect(await statusOf(waiting)).toBe("canceled");
    expect(await journal(waiting)).toEqual([
      `Closed: pull request ${PR} was merged, so this waiting work is moot. The board sweep found it.`,
    ]);

    expect(await statusOf(stuck)).toBe("blocked");
    expect(await statusOf(open)).toBe("waiting");
    expect(lines).toContain(
      `closed waiting work item ${waiting.id} for sam: pull request ${PR} was merged`,
    );
  });
});
