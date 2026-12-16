import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { TeamConfig } from "@outstaff/core";
import { manualClock } from "#/clock.js";
import type { ManualClock } from "#/types.js";
import { createScheduler } from "#/scheduler/index.js";
import type { BlockNotice } from "#/scheduler/types.js";
import { openStore } from "#/store/open.js";
import type { Store } from "#/store/types.js";
import { schedulerWorkSource } from "#/work-source.js";

const team = {
  people: [],
  policies: {
    agent_loop_guard: { max_runs_per_subject_per_hour: 12 },
    usage: { defer_scheduled_at: 0.85, pause_automatic_at: 0.95 },
    retry: { base_minutes: 1, cap_minutes: 30, max_failures: 2 },
  },
} as unknown as Pick<TeamConfig, "people" | "humans" | "policies">;

describe("work source: failed runs", () => {
  let store: Store;
  let clock: ManualClock;
  let blocked: BlockNotice[];

  beforeEach(async () => {
    clock = manualClock();
    store = await openStore("sqlite://:memory:", { now: () => clock.now() });
    blocked = [];
  });

  afterEach(async () => {
    await store.close();
  });

  const build = () => {
    const scheduler = createScheduler({ store, team, clock });
    const source = schedulerWorkSource({
      scheduler,
      store,
      team,
      onBlocked: (b) => void blocked.push(b),
    });

    return { scheduler, source };
  };

  it("backs off, offers other work, then blocks and notifies after the limit", async () => {
    const { scheduler, source } = build();
    const a = await scheduler.enqueue({
      person: "ann",
      kind: "task",
      title: "a",
      trigger: "human",
    });

    await scheduler.enqueue({ person: "ann", kind: "task", title: "b", trigger: "human" });

    expect((await source.next("ann"))?.workItem.id).toBe(a.id);
    await source.fail("ann", a.id, "runtime crashed\nat line 3");
    expect(blocked).toEqual([]);

    const b = await source.next("ann");
    expect(b?.workItem.title).toBe("b");
    await source.handBack("ann", b!.workItem.id, { summary: "done", links: [], status: "done" });
    expect(await source.next("ann")).toBeUndefined();

    clock.advance(60_000);
    expect((await source.next("ann"))?.workItem.id).toBe(a.id);
    await source.fail("ann", a.id, "runtime crashed\nat line 3");

    expect(blocked).toHaveLength(1);
    expect(blocked[0]).toMatchObject({
      code: "failures",
      reason: "failed 2 times: runtime crashed",
      item: { id: a.id, status: "blocked" },
    });
  });
});

describe("work source: runs lost to agent restarts", () => {
  let store: Store;
  let clock: ManualClock;
  let blocked: BlockNotice[];

  beforeEach(async () => {
    clock = manualClock();
    store = await openStore("sqlite://:memory:", { now: () => clock.now() });
    blocked = [];
  });

  afterEach(async () => {
    await store.close();
  });

  it("gives the agent's last exit as the reason, blocks on the limit, says why in the list, and retries on a redeploy", async () => {
    const lostTeam = { ...team, scheduler: { lost_runs: { max_losses: 2, backoff_seconds: [5] } } };
    const scheduler = createScheduler({ store, team: lostTeam, clock });
    const source = schedulerWorkSource({
      scheduler,
      store,
      team,
      onBlocked: (b) => void blocked.push(b),
    });

    const a = await scheduler.enqueue({
      person: "ann",
      kind: "task",
      title: "a",
      trigger: "human",
    });

    const start = (deployment: string) => ({
      at: clock.now().toISOString(),
      deployment,
      lastExit: {
        at: "2030-01-01T00:00:00.000Z",
        reason: "out of memory: 2.0 GiB of its 2.0 GiB limit in use when last seen",
        oom: true,
      },
    });

    for (let i = 0; i < 2; i++) {
      expect((await source.next("ann"))?.workItem.id).toBe(a.id);
      await source.accept("ann", a.id, { runtime: "claude", level: "mid", model: "sonnet" });
      expect(await source.reconcile("ann", [], start("d1"))).toEqual([]);
      clock.advance(5_000);
    }

    expect((await store.listRuns(a.id))[0]?.error).toBe(
      "the agent restarted without this item running: its previous process ran out of memory: 2.0 GiB of its 2.0 GiB limit in use when last seen (last seen at 2030-01-01T00:00:00.000Z).",
    );

    expect(blocked).toEqual([
      expect.objectContaining({ code: "lost", lost: expect.objectContaining({ losses: 2 }) }),
    ]);

    const [listed] = await source.list("ann", {});
    expect(listed).toMatchObject({ status: "blocked" });
    expect(listed?.why).toMatch(/^Runs lost 2 times in a row; the last: the agent restarted /);

    await source.reconcile("ann", [], start("d2"));
    expect((await store.getItem(a.id))?.status).toBe("queued");
    expect((await source.next("ann"))?.workItem.id).toBe(a.id);
  });
});

describe("work source: a chat session beside running work", () => {
  it("offers the running work's subjects and journal with the session", async () => {
    const clock = manualClock();
    const store = await openStore("sqlite://:memory:", { now: () => clock.now() });
    const scheduler = createScheduler({ store, team, clock });
    const source = schedulerWorkSource({ scheduler, store, team });

    const work = await scheduler.enqueue({
      person: "ann",
      kind: "assigned",
      title: "assigned: ACME-1",
      trigger: "human",
      subject: { type: "ticket", ref: "ACME-1" },
    });

    await source.next("ann");
    await store.appendJournal(work.id, "ann", "Tried the index.");

    const chat = await scheduler.enqueue({
      person: "ann",
      kind: "chat",
      title: "Chat: how is it going?",
      trigger: "human",
      subject: { type: "chat", ref: "D1:t1" },
    });

    await store.upsertSubject("chat_origin", chat.id, {
      channel: "D1",
      thread: "t1",
      requester: { id: "U1" },
      claimed: [],
      about: { id: work.id, title: work.title, state: "running" },
    });

    await store.appendJournal(chat.id, "office", "Dana replied in chat.");

    const offer = await source.next("ann");
    expect(offer?.workItem.id).toBe(chat.id);
    expect(offer?.workItem.origin?.about).toEqual({
      id: work.id,
      title: work.title,
      state: "running",
    });

    expect(offer?.context.subjects.map((s) => `${s.type} ${s.ref}`)).toContain("ticket ACME-1");
    expect(offer?.context.journal.map((j) => j.text)).toEqual([
      "Tried the index.",
      "Dana replied in chat.",
    ]);

    await store.close();
  });
});

describe("work source: a run cut short by a shutdown", () => {
  let store: Store;
  let clock: ManualClock;

  beforeEach(async () => {
    clock = manualClock();
    store = await openStore("sqlite://:memory:", { now: () => clock.now() });
  });

  afterEach(async () => {
    await store.close();
  });

  it("queues the item first and offers it again with its session, without a failure or a loop count", async () => {
    const scheduler = createScheduler({ store, team, clock });
    const handedBack: string[] = [];
    const source = schedulerWorkSource({
      scheduler,
      store,
      team,
      onHandedBack: async (_item, result) => void handedBack.push(result.status),
    });

    const a = await scheduler.enqueue({
      person: "ann",
      kind: "task",
      title: "a",
      trigger: "agent",
    });

    await scheduler.enqueue({ person: "ann", kind: "task", title: "b", trigger: "agent" });

    const first = await source.next("ann");
    expect(first?.workItem.id).toBe(a.id);
    expect(first?.interrupted).toBeUndefined();
    await source.accept("ann", a.id, { runtime: "claude", level: "mid", model: "sonnet" });
    await source.setSession("ann", a.id, "s-1");
    await source.handBack("ann", a.id, { summary: "stopped", links: [], status: "interrupted" });

    expect(await store.getItem(a.id)).toMatchObject({
      status: "queued",
      failures: 0,
      sessionId: "s-1",
      notBefore: null,
    });

    expect(await store.countLoopGuard(a.id, 3_600_000)).toBe(0);
    expect((await store.listRuns(a.id))[0]).toMatchObject({ outcome: "interrupted" });

    const again = await source.next("ann");
    expect(again?.workItem.id).toBe(a.id);
    expect(again).toMatchObject({ sessionId: "s-1", interrupted: true });
    expect(handedBack).toEqual(["interrupted"]);
  });
});

describe("work source: an item stopped as it would start", () => {
  it("cancels it and offers the next item instead", async () => {
    const clock = manualClock();
    const store = await openStore("sqlite://:memory:", { now: () => clock.now() });
    // The ticket closes between picking the first item and starting it: the second check stops it.
    let checks = 0;
    const scheduler = createScheduler({
      store,
      team,
      clock,
      stopped: async (item) =>
        item.title === "a" && ++checks === 2 ? "Canceled: its ticket was closed." : undefined,
    });

    const source = schedulerWorkSource({ scheduler, store, team });
    const a = await scheduler.enqueue({
      person: "ann",
      kind: "task",
      title: "a",
      trigger: "human",
    });

    await scheduler.enqueue({ person: "ann", kind: "task", title: "b", trigger: "human" });

    expect((await source.next("ann"))?.workItem.title).toBe("b");
    expect((await store.getItem(a.id))?.status).toBe("canceled");
    await store.close();
  });
});

describe("work source: the status of the item's ticket", () => {
  let store: Store;
  let clock: ManualClock;

  beforeEach(async () => {
    clock = manualClock();
    store = await openStore("sqlite://:memory:", { now: () => clock.now() });
  });

  afterEach(async () => {
    await store.close();
  });

  it("offers the ticket's status and whether it is the agent's, as the work state last saw it, and none when it knows none", async () => {
    const scheduler = createScheduler({ store, team, clock });
    const source = schedulerWorkSource({ scheduler, store, team });
    await store.upsertSubject("ticket", "ACME-1", { key: "ACME-1", status: "backlog" });
    await store.upsertSubject("ticket", "ACME-2", { key: "ACME-2" });
    await store.upsertSubject("ticket", "ACME-3", {
      key: "ACME-3",
      status: "active",
      assignee: { kind: "agent", id: "sam" },
    });

    await store.upsertSubject("ticket", "ACME-4", {
      key: "ACME-4",
      status: "blocked",
      assignee: { kind: "agent", id: "priya" },
    });

    for (const ref of ["ACME-1", "ACME-2", "ACME-3", "ACME-4"]) {
      await scheduler.enqueue({
        person: "sam",
        kind: "ticket_comment",
        title: ref,
        trigger: "human",
        subject: { type: "ticket", ref },
      });
    }

    await scheduler.enqueue({ person: "sam", kind: "chat", title: "Hi", trigger: "human" });

    const offered = [];
    for (let o = await source.next("sam"); o; o = await source.next("sam")) {
      offered.push(o.workItem);
      await source.handBack("sam", o.workItem.id, { summary: "ok", links: [], status: "silent" });
    }

    expect(Object.fromEntries(offered.map((w) => [w.title, w.ticketStatus]))).toEqual({
      "ACME-1": "backlog",
      "ACME-2": undefined,
      "ACME-3": "active",
      "ACME-4": "blocked",
      Hi: undefined,
    });

    // Whether the ticket is the agent's own: only ACME-3 is assigned to sam.
    expect(offered.filter((w) => w.assignedToYou).map((w) => w.title)).toEqual(["ACME-3"]);
    expect(offered.find((w) => w.title === "ACME-3")).toMatchObject({ assignedToYou: true });
  });

  it("offers the human the hand-back goes to: the chat thread's requester, else the ticket's, never for a peer's review nor without a ticket", async () => {
    const humans = [
      { name: "Jordan Lee", identities: { tracker: "jordan", vcs: "jlee", chat: "U1" } },
      { name: "Ada Admin", identities: { tracker: "ada" } },
    ];

    const withHumans = { ...team, humans };
    const scheduler = createScheduler({ store, team: withHumans, clock });
    const source = schedulerWorkSource({ scheduler, store, team: withHumans });
    await store.upsertSubject("ticket", "ACME-1", { key: "ACME-1", requester: "ada" });
    const asked = await scheduler.enqueue({
      person: "sam",
      kind: "assigned",
      title: "chat",
      trigger: "human",
      subject: { type: "ticket", ref: "ACME-1" },
    });

    await store.upsertSubject("chat_origin", asked.id, {
      channel: "C1",
      thread: "1.0",
      requester: { id: "U1", name: "jordan.lee" },
      direct: false,
      participant: true,
      claimed: [],
    });

    for (const [title, kind] of [
      ["ticket", "assigned"],
      ["review", "review"],
    ]) {
      await scheduler.enqueue({
        person: "sam",
        kind: kind!,
        title: title!,
        trigger: "human",
        subject: { type: "ticket", ref: "ACME-1" },
      });
    }

    await store.upsertSubject("ticket", "ACME-2", { key: "ACME-2" });
    for (const [title, ref] of [
      ["fallback", "ACME-2"],
      ["no ticket", undefined],
    ]) {
      await scheduler.enqueue({
        person: "sam",
        kind: "assigned",
        title: title!,
        trigger: "human",
        ...(ref ? { subject: { type: "ticket", ref } } : {}),
      });
    }

    const offered = [];
    for (let o = await source.next("sam"); o; o = await source.next("sam")) {
      offered.push(o.workItem);
      await source.handBack("sam", o.workItem.id, { summary: "ok", links: [], status: "silent" });
    }

    expect(Object.fromEntries(offered.map((w) => [w.title, w.recipient]))).toEqual({
      chat: { name: "Jordan Lee", handles: ["jlee", "jordan", "jordan.lee"] },
      ticket: { name: "Ada Admin", handles: ["ada"] },
      review: undefined,
      fallback: { name: "Jordan Lee", handles: ["jlee", "jordan"] },
      "no ticket": undefined,
    });
  });
});

describe("work source: the lesson check of a round with something to learn from", () => {
  let store: Store;
  let clock: ManualClock;

  beforeEach(async () => {
    clock = manualClock();
    store = await openStore("sqlite://:memory:", { now: () => clock.now() });
  });

  afterEach(async () => {
    await store.close();
  });

  it("journals whether the hand-back was refused for a lesson, and what the agent kept", async () => {
    const scheduler = createScheduler({ store, team, clock });
    const lessons: unknown[] = [];
    const source = schedulerWorkSource({
      scheduler,
      store,
      team,
      onHandedBack: async (_item, result) => void lessons.push(result.lesson),
    });

    const kept = {
      noted: { from: ["ada-admin"], refused: true, kept: "noted" as const },
      nothing: { from: ["ada-admin", "grace-lead"], refused: false, kept: "nothing" as const },
      unanswered: { from: ["ada-admin"], refused: true, kept: "unanswered" as const },
      teammate: {
        from: [],
        teammates: ["mira"],
        refused: true,
        kept: "noted" as const,
      },
      reviewed: {
        from: ["ada-admin"],
        reviewed: true as const,
        refused: false,
        kept: "nothing" as const,
      },
    };

    const journals: string[] = [];
    const all = [
      kept.noted,
      kept.nothing,
      kept.unanswered,
      kept.teammate,
      kept.reviewed,
      undefined,
    ];

    for (const lesson of all) {
      const w = await scheduler.enqueue({
        person: "sam",
        kind: "review_feedback",
        title: "r",
        trigger: "human",
      });

      await source.next("sam");
      await source.handBack("sam", w.id, {
        summary: "Addressed the review.",
        links: [],
        status: "silent",
        ...(lesson ? { lesson } : {}),
      });

      journals.push((await store.readJournal(w.id)).map((j) => j.text).join("\n"));
    }

    expect(lessons).toEqual(all);
    expect(journals).toEqual([
      "Addressed the review.\n\nLesson check: feedback from ada-admin, a trusted human; the hand-back was refused once to ask for a lesson; a note changed in the round.",
      "Addressed the review.\n\nLesson check: feedback from ada-admin, grace-lead, trusted humans; the agent said there was nothing to keep.",
      "Addressed the review.\n\nLesson check: feedback from ada-admin, a trusted human; the hand-back was refused once to ask for a lesson; no note changed, and the agent did not say there was nothing to keep.",
      "Addressed the review.\n\nLesson check: feedback from mira, a teammate; the hand-back was refused once to ask for a lesson; a note changed in the round.",
      "Addressed the review.\n\nLesson check: feedback from ada-admin, a trusted human; a review of a teammate's pull request; the agent said there was nothing to keep.",
      "Addressed the review.",
    ]);
  });
});

describe("work source: the PM's escalation of an unblock round", () => {
  let store: Store;
  let clock: ManualClock;

  beforeEach(async () => {
    clock = manualClock();
    store = await openStore("sqlite://:memory:", { now: () => clock.now() });
  });

  afterEach(async () => {
    await store.close();
  });

  it("ends a blocked unblock round done, as an escalation, also when the hand-back is retried", async () => {
    const scheduler = createScheduler({ store, team, clock });
    const handedBack: { status: string; escalated?: boolean | undefined }[] = [];
    const source = schedulerWorkSource({
      scheduler,
      store,
      team,
      onHandedBack: async (_item, result) => void handedBack.push(result),
    });

    const item = await scheduler.enqueue({
      person: "pia",
      kind: "unblock",
      title: "Unblock ACME-23",
      trigger: "agent",
      subject: { type: "ticket", ref: "ACME-23" },
    });

    expect((await source.next("pia"))?.workItem.id).toBe(item.id);
    const back = { summary: "Only ada can choose.", links: [], status: "blocked" as const };
    await source.handBack("pia", item.id, back);
    await source.handBack("pia", item.id, back);

    expect((await store.getItem(item.id))?.status).toBe("done");
    expect(handedBack).toMatchObject([
      { status: "done", escalated: true },
      { status: "done", escalated: true },
    ]);
  });

  it("leaves a blocked hand-back of any other kind blocked", async () => {
    const scheduler = createScheduler({ store, team, clock });
    const source = schedulerWorkSource({ scheduler, store, team });
    const item = await scheduler.enqueue({
      person: "sam",
      kind: "assigned",
      title: "ACME-23",
      trigger: "human",
      subject: { type: "ticket", ref: "ACME-23" },
    });

    await source.next("sam");
    await source.handBack("sam", item.id, { summary: "stuck", links: [], status: "blocked" });
    expect((await store.getItem(item.id))?.status).toBe("blocked");
  });
});
