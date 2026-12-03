import {
  createFakeTracker,
  createFakeVcs,
  type FakeTracker,
  type FakeVcs,
} from "@outstaff/core/fakes";
import type { CanonicalStatus, WorkflowEvent } from "@outstaff/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { manualClock } from "#/clock.js";
import { teamConfig } from "#/intake/__tests__/test-support.js";
import { openStore } from "#/store/open.js";
import type { Store } from "#/store/types.js";
import type { ManualClock } from "#/types.js";
import { createWorkState } from "#/workstate/workstate.js";
import type { WorkState } from "#/workstate/types.js";

const silent = { debug() {}, info() {}, warn() {}, error() {} };
const DANA = { kind: "human" as const, id: "dana" };

const PM = {
  handle: "pia",
  name: "Pia",
  role: "pm",
  level: "mid",
  identities: { tracker: "pia" },
};

describe("work state: a human's answer that settles blocked tickets", () => {
  let clock: ManualClock;
  let store: Store;
  let tracker: FakeTracker;
  let vcs: FakeVcs;
  let ws: WorkState;
  let seen: WorkflowEvent[];
  let n = 0;
  let dana: string;

  beforeEach(async () => {
    clock = manualClock();
    store = await openStore("sqlite::memory:", { now: () => clock.now() });
    tracker = createFakeTracker({ now: clock.now });
    vcs = createFakeVcs({ now: clock.now });
    seen = [];
    const base = teamConfig();
    ws = await createWorkState({
      store,
      ports: { vcs, tracker },
      team: teamConfig({ people: [...base.people, PM] }),
      clock,
      logger: silent,
    });

    ws.onEvent((e) => void seen.push(e));
    dana = (await tracker.seed.member({ name: "Dana", username: "dana" })).id;
  });

  afterEach(async () => {
    await ws.stop();
    await store.close();
  });

  const apply = (event: Omit<WorkflowEvent, "actor"> & { actor?: WorkflowEvent["actor"] }) =>
    ws.apply(
      { actor: DANA, ...event },
      { source: "tracker", externalId: `e${++n}`, trusted: true },
    );

  const moved = (key: string) =>
    apply({ type: "ticket.moved", subject: { ticket: key }, data: {} });

  const ticket = async (title: string, status: CanonicalStatus, assignee?: string) => {
    const { key } = await tracker.createIssue({ title, body: "", status });
    if (assignee) {
      await tracker.assign(key, assignee);
    }

    await moved(key);
    return key;
  };

  const comment = (on: string, body: string, data: Record<string, unknown> = {}) =>
    apply({
      type: "ticket.commented",
      subject: { ticket: on },
      data: { body, commentId: `c${++n}`, url: `https://acme.example/${on}#c${n}`, ...data },
    });

  const decisions = () =>
    seen
      .filter((e) => e.type === "ticket.decision_given")
      .map((e) => ({ subject: e.subject.ticket, tickets: e.data["tickets"], by: e.data["by"] }));

  it("raises one event for every blocked ticket a comment elsewhere names, with the answer, once per answer", async () => {
    const [a, b] = [
      await ticket("Scope", "blocked", dana),
      await ticket("Scope too", "blocked", dana),
    ];

    const other = await ticket("Elsewhere", "active");
    await comment(other, `Option 1 for ${a.toLowerCase()} and ${b}: the dashboard side.`, {
      commentId: "c-answer",
    });

    expect(decisions()).toEqual([
      {
        subject: a,
        by: "dana",
        tickets: [
          { ticket: a, holder: "dana", why: "named in the answer" },
          { ticket: b, holder: "dana", why: "named in the answer" },
        ],
      },
    ]);

    const [event] = seen.filter((e) => e.type === "ticket.decision_given");
    expect(event!.data["answer"]).toMatchObject({
      actor: "dana",
      kind: "ticket_comment",
      body: `Option 1 for ${a.toLowerCase()} and ${b}: the dashboard side.`,
      commentId: "c-answer",
    });

    // The same answer delivered again wakes no one.
    await comment(other, `Option 1 for ${a} and ${b}.`, { commentId: "c-answer", url: "same" });
    expect(decisions()).toHaveLength(1);
  });

  it("adds the blocked tickets a named one blocks and its blocked parent, but not the ticket commented on", async () => {
    const a = await ticket("Scope", "blocked", dana);
    const waits = await ticket("Waits on the scope", "blocked");
    const parent = await ticket("Parent", "blocked");
    await tracker.link(a, waits, "blocks");
    await tracker.setParent!(a, parent);
    await Promise.all([moved(a), moved(waits)]);
    const on = await ticket("Asked here", "blocked", dana);

    await comment(on, `Go with option 1, for ${on} and ${a}.`);
    expect(decisions()).toEqual([
      {
        subject: a,
        by: "dana",
        tickets: [
          { ticket: a, holder: "dana", why: "named in the answer" },
          { ticket: waits, why: `blocked by ${a}` },
          { ticket: parent, why: `parent of ${a}` },
        ],
      },
    ]);
  });

  it("counts a ticket the PM holds, and reads a document comment's anchor text", async () => {
    const pia = (await tracker.seed.member({ name: "Pia", username: "pia", kind: "agent" })).id;
    const a = await ticket("Scope", "blocked", pia);
    await apply({
      type: "doc.commented",
      subject: { doc: "doc-1", ticket: "ACME-999" },
      data: {
        body: "sure",
        anchorText: `Scope of ${a}: confirm rescoping it to the dashboard side`,
        docId: "doc-1",
        commentId: "dc-1",
        url: "https://docs.acme.example/plan#dc-1",
      },
    });

    expect(decisions()).toEqual([
      {
        subject: a,
        by: "dana",
        tickets: [{ ticket: a, holder: "pia", why: "named in the answer" }],
      },
    ]);

    const [event] = seen.filter((e) => e.type === "ticket.decision_given");
    expect(event!.data["answer"]).toMatchObject({
      kind: "doc_comment",
      body: "sure",
      anchorText: `Scope of ${a}: confirm rescoping it to the dashboard side`,
      url: "https://docs.acme.example/plan#dc-1",
    });
  });

  it("counts the ticket a commented document was written for, when the comment names it", async () => {
    const a = await ticket("Plan", "blocked", dana);
    await apply({
      type: "doc.commented",
      subject: { doc: "doc-2", ticket: a },
      data: { body: `Go ahead with ${a}.`, docId: "doc-2", commentId: "dc-2" },
    });

    expect(decisions()).toEqual([
      {
        subject: a,
        by: "dana",
        tickets: [{ ticket: a, holder: "dana", why: "named in the answer" }],
      },
    ]);
  });

  it("reads a chat message once, whichever agents it was written to", async () => {
    const a = await ticket("Scope", "blocked", dana);
    const message = { channel: "C1", messageId: "m1", text: `${a}: option 2` };
    for (const person of ["sam", "pia"]) {
      await ws.apply(
        {
          type: "chat.message",
          subject: { chat: { channel: "C1" } },
          actor: { kind: "human", id: "U0DANA" },
          data: { body: `${a}: option 2`, addressed: person, message },
        },
        { source: "chat", externalId: `${person}:C1:m1`, trusted: true },
      );
    }

    expect(decisions()).toEqual([
      {
        subject: a,
        by: "U0DANA",
        tickets: [{ ticket: a, holder: "dana", why: "named in the answer" }],
      },
    ]);

    const [event] = seen.filter((e) => e.type === "ticket.decision_given");
    expect(event!.data["answer"]).toMatchObject({ kind: "chat", body: `${a}: option 2` });
  });

  it("raises nothing for an agent, an untrusted human, a ticket that is not blocked or is with an agent, or no text", async () => {
    const sam = (await tracker.seed.member({ name: "Sam", username: "sam", kind: "agent" })).id;
    const blocked = await ticket("Scope", "blocked", dana);
    const open = await ticket("Open", "active", dana);
    const withSam = await ticket("Sam's", "blocked", sam);
    const other = await ticket("Elsewhere", "active");
    await apply({
      type: "ticket.commented",
      subject: { ticket: other },
      actor: { kind: "agent", id: "sam" },
      data: { body: `About ${blocked}.` },
    });

    await comment(other, `About ${blocked}.`, { untrusted: true });
    await comment(other, `About ${open}, ${withSam} and ACME-404.`);
    await apply({ type: "ticket.commented", subject: { ticket: other }, data: {} });
    expect(decisions()).toEqual([]);
  });

  it("keeps a decision for the board sweep: a human's answer naming the ticket, or a `Decision:` comment on it", async () => {
    const a = await ticket("Scope", "blocked", dana);
    const b = await ticket("Scope too", "blocked", dana);
    const other = await ticket("Elsewhere", "active");
    await comment(other, `${a}: option 1.`, { url: "https://acme.example/answer" });
    await apply({
      type: "ticket.commented",
      subject: { ticket: b },
      actor: { kind: "agent", id: "pia" },
      data: { body: "Decision: option 1, as dana said.", url: "https://acme.example/decision" },
    });

    const kept = async (key: string) => (await store.getSubject("ticket_decision", key))?.data;
    expect(await kept(a)).toMatchObject({ url: "https://acme.example/answer" });
    expect(await kept(b)).toMatchObject({ url: "https://acme.example/decision" });
    expect(await kept(other)).toBeUndefined();
  });
});
