import { createFakeTracker, createFakeVcs, type FakeTracker } from "@outstaff/core/fakes";
import type { CanonicalStatus, WorkflowEvent } from "@outstaff/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { manualClock } from "#/clock.js";
import { teamConfig } from "#/intake/__tests__/test-support.js";
import { openStore } from "#/store/open.js";
import type { Store } from "#/store/types.js";
import type { ManualClock } from "#/types.js";
import { addWorkingDays, remindAfter } from "#/workstate/reminders.js";
import { createWorkState } from "#/workstate/workstate.js";
import type { WorkState } from "#/workstate/types.js";

const silent = { debug() {}, info() {}, warn() {}, error() {} };
const DANA = { kind: "human" as const, id: "dana" };
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

describe("addWorkingDays", () => {
  const at = (iso: string) => Date.parse(iso);
  const iso = (t: number) => new Date(t).toISOString();

  it("counts Monday to Friday in UTC, skipping the weekend", () => {
    // 2030-01-01 is a Tuesday.
    expect(iso(addWorkingDays(at("2030-01-01T10:00:00Z"), 2))).toBe("2030-01-03T10:00:00.000Z");
    // Friday plus two working days is Tuesday.
    expect(iso(addWorkingDays(at("2030-01-04T10:00:00Z"), 2))).toBe("2030-01-08T10:00:00.000Z");
    // A question asked on Saturday counts from Monday.
    expect(iso(addWorkingDays(at("2030-01-05T10:00:00Z"), 1))).toBe("2030-01-07T10:00:00.000Z");
  });

  it("reads policies.unblock.remind_after: 2 by default, nothing when off", () => {
    expect(remindAfter({ policies: undefined })).toBe(2);
    expect(remindAfter(teamConfig({ policies: { unblock: { remind_after: 5 } } }))).toBe(5);
    expect(remindAfter(teamConfig({ policies: { unblock: { remind_after: "off" } } }))).toBe(
      undefined,
    );
  });
});

describe("work state: reminding a human of a question that waits on them", () => {
  let clock: ManualClock;
  let store: Store;
  let tracker: FakeTracker;
  let ws: WorkState;
  let seen: WorkflowEvent[];
  let n = 0;

  const build = async (unblock?: Record<string, unknown>) => {
    ws = await createWorkState({
      store,
      ports: { vcs: createFakeVcs({ now: clock.now }), tracker },
      team: teamConfig({ policies: unblock ? { unblock } : {} }),
      clock,
      logger: silent,
    });

    ws.onEvent((e) => void seen.push(e));
  };

  beforeEach(async () => {
    // A Friday morning.
    clock = manualClock("2030-01-04T10:00:00.000Z");
    store = await openStore("sqlite::memory:", { now: () => clock.now() });
    tracker = createFakeTracker({ now: clock.now });
    seen = [];
  });

  afterEach(async () => {
    await ws.stop();
    await store.close();
  });

  const touched = (key: string) =>
    ws.apply(
      { actor: DANA, type: "ticket.moved", subject: { ticket: key }, data: {} },
      { source: "tracker", externalId: `e${++n}`, trusted: true },
    );

  /** The tracker member id of a human, seeded once. */
  const member = async (username: string) =>
    (await tracker.members()).find((m) => m.username === username)?.id ??
    (await tracker.seed.member({ name: username, username })).id;

  const ticket = async (status: CanonicalStatus, assignee: string) => {
    const { key } = await tracker.createIssue({ title: "Pick a tone", body: "", status });
    await tracker.assign(key, await member(assignee));
    await touched(key);
    return key;
  };

  const reminders = () =>
    seen
      .filter((e) => e.type === "ticket.question_waiting")
      .map((e) => ({ ticket: e.subject.ticket, human: e.data["human"], since: e.data["since"] }));

  /** Polls once after `ms`. */
  const poll = async (ms: number) => {
    clock.advance(ms);
    await ws.followMerges();
  };

  it("is not sent before remind_after, is sent once after it, and again only a period later", async () => {
    await build();
    const key = await ticket("blocked", "dana");
    await ws.followMerges();
    // Never within minutes of the question.
    await poll(5 * MINUTE);
    // Monday 10:00 is one working day on.
    await poll(3 * DAY - 5 * MINUTE);
    await poll(DAY - MINUTE);
    expect(reminders()).toEqual([]);

    // Tuesday 10:00: two working days.
    await poll(MINUTE);
    await poll(MINUTE);
    await poll(HOUR);
    expect(reminders()).toEqual([
      { ticket: key, human: "dana", since: "2030-01-04T10:00:00.000Z" },
    ]);

    // The next one two working days after the reminder: Thursday 10:00.
    await poll(2 * DAY - HOUR - 2 * MINUTE);
    expect(reminders()).toHaveLength(1);
    await poll(2 * MINUTE);
    expect(reminders()).toHaveLength(2);
  });

  it("starts over when the ticket goes to another human, and forgets one no longer waiting", async () => {
    await build();
    const key = await ticket("blocked", "dana");
    const other = await ticket("blocked", "dana");
    await ws.followMerges();
    await poll(2 * DAY);
    await tracker.assign(key, await member("grace"));
    await touched(key);
    await tracker.transition(other, "active");
    await touched(other);
    // Tuesday 10:00: two working days since dana had them both.
    await poll(2 * DAY);
    expect(reminders()).toEqual([]);

    await tracker.transition(other, "blocked");
    await touched(other);
    await poll(MINUTE);
    expect(reminders()).toEqual([]);
  });

  it("keeps when it first saw the question across a restart of the office", async () => {
    await build();
    const key = await ticket("blocked", "dana");
    await ws.followMerges();
    await poll(DAY);
    await ws.stop();
    // The office starts again on the same store, on Monday.
    await build();
    await poll(2 * DAY);
    expect(reminders()).toEqual([]);
    await poll(DAY);
    expect(reminders()).toEqual([
      { ticket: key, human: "dana", since: "2030-01-04T10:00:00.000Z" },
    ]);
  });

  it("sends none when policies.unblock.remind_after is off", async () => {
    await build({ remind_after: "off" });
    await ticket("blocked", "dana");
    await ws.followMerges();
    await poll(10 * DAY);
    expect(reminders()).toEqual([]);
  });
});
