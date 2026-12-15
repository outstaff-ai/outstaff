import {
  createFakeTracker,
  createFakeVcs,
  type FakeTracker,
  type FakeVcs,
} from "@outstaff/core/fakes";
import type { CanonicalStatus, WorkflowEvent } from "@outstaff/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { manualClock } from "#/clock.js";
import { REPO, teamConfig } from "#/intake/__tests__/test-support.js";
import { openStore } from "#/store/open.js";
import type { Store } from "#/store/types.js";
import type { ManualClock } from "#/types.js";
import { createWorkState } from "#/workstate/workstate.js";
import type { WorkState } from "#/workstate/types.js";

const silent = { debug() {}, info() {}, warn() {}, error() {} };
const DANA = { kind: "human" as const, id: "dana" };
const SAM_BOT = "acme-sam[bot]";
const HOUR = 60 * 60 * 1000;
const STEP = "Open the pull request that points the runner at the new image.";

describe("work state: the step an agent takes once its pull request merges", () => {
  let clock: ManualClock;
  let store: Store;
  let tracker: FakeTracker;
  let vcs: FakeVcs;
  let ws: WorkState;
  let seen: WorkflowEvent[];
  let n = 0;

  const build = async () => {
    ws = await createWorkState({
      store,
      ports: { vcs, tracker },
      team: teamConfig({
        policies: {
          merge_checks: { wait_for_start_minutes: 1, settle_minutes: 0 },
          reconcile: { every: "1h", stale_hours: 48 },
        },
      }),
      clock,
      logger: silent,
    });

    ws.onEvent((e) => void seen.push(e));
  };

  beforeEach(async () => {
    clock = manualClock();
    store = await openStore("sqlite::memory:", { now: () => clock.now() });
    // Sam is a member of the tracker, as the team file maps it.
    tracker = createFakeTracker({
      now: clock.now,
      actor: { id: "u-sam", name: "Sam", kind: "agent" },
    });

    vcs = createFakeVcs({ now: clock.now });
    seen = [];
    await build();
  });

  afterEach(async () => {
    await ws.stop();
    await store.close();
  });

  const apply = (event: Omit<WorkflowEvent, "actor">) =>
    ws.apply(
      { actor: DANA, ...event },
      { source: "tracker", externalId: `e${++n}`, trusted: true },
    );

  const ticket = async (status: CanonicalStatus, assignee?: string) => {
    const { key } = await tracker.createIssue({ title: "Runner image", body: "", status });
    if (assignee) {
      await tracker.assign(key, assignee);
    }

    await apply({ type: "ticket.moved", subject: { ticket: key }, data: {} });
    return key;
  };

  /** Sam's pull request for the ticket, opened. */
  const opened = async (key: string) => {
    const p = await vcs.seed.pullRequest(REPO, {
      author: { login: SAM_BOT, kind: "agent" },
      title: "Build the image",
      body: `Closes ${key}`,
    });

    await apply({ type: "pr.opened", subject: { pr: { repo: REPO, number: p.number } }, data: {} });
    return p.number;
  };

  const handedBack = (key: string, data: Record<string, unknown>) =>
    ws.heard({
      type: "agent.handed_back",
      at: clock.now().toISOString(),
      actor: { kind: "agent", id: "sam" },
      subject: { ticket: key },
      data: { kind: "assigned", status: "done", afterMerge: STEP, ...data },
    });

  const merge = async (number: number) => {
    const heard = seen.length;
    await vcs.seed.merge(REPO, number, "dana");
    await apply({ type: "pr.merged", subject: { pr: { repo: REPO, number } }, data: {} });
    clock.advance(61_000);
    await ws.followMerges();
    // The office hears what it judged, as the live pipeline does.
    for (const e of seen.slice(heard)) {
      await ws.heard({ ...e, at: clock.now().toISOString() });
    }
  };

  const passed = () =>
    seen.filter((e) => e.type === "pr.merge_checks_passed").map((e) => e.data["afterMerge"]);

  it("keeps a done hand-back's step on the ticket's pull request, and its merge carries it", async () => {
    const key = await ticket("review");
    const number = await opened(key);
    await handedBack(key, {});
    expect(ws.pullRequests(number)[0]!.afterMerge).toBe(STEP);

    // A refresh of the pull request keeps it, and so does a restart.
    await apply({ type: "pr.synchronize", subject: { pr: { repo: REPO, number } }, data: {} });
    await ws.stop();
    await build();
    expect(ws.pullRequests(number)[0]!.afterMerge).toBe(STEP);

    // A later hand-back with no step leaves it.
    await handedBack(key, { afterMerge: undefined });
    await merge(number);
    expect(passed()).toEqual([STEP]);
    // The merge that took the step to the agent keeps it.
    expect(ws.pullRequests(number)[0]!.afterMerge).toBe(STEP);
  });

  it("moves to the fix of a merge whose checks failed, and is gone once a merge took it to the agent", async () => {
    const key = await ticket("review");
    const first = await opened(key);
    await handedBack(key, {});
    const { mergeCommitSha } = await vcs.seed.merge(REPO, first, "dana");
    await vcs.seed.check(REPO, mergeCommitSha!, { name: "deploy", status: "failure" });
    await apply({ type: "pr.merged", subject: { pr: { repo: REPO, number: first } }, data: {} });
    const failed = seen.find((e) => e.type === "pr.merge_checks_failed");
    expect(failed?.data["afterMerge"]).toBe(STEP);

    const fix = await opened(key);
    await handedBack(key, { afterMerge: undefined });
    await merge(fix);
    expect(passed()).toEqual([STEP]);
    expect(ws.prsOfTicket(key).map((p) => p.afterMerge)).toEqual([undefined, undefined]);

    const next = await opened(key);
    await merge(next);
    expect(passed()).toEqual([STEP, undefined]);
  });

  it("goes on a pull request merged in the round whose checks have not passed, and not on one that passed", async () => {
    const key = await ticket("review");
    const first = await opened(key);
    await merge(first);
    const second = await opened(key);
    await vcs.seed.merge(REPO, second, "sam");
    await apply({ type: "pr.merged", subject: { pr: { repo: REPO, number: second } }, data: {} });
    await handedBack(key, {});
    expect(ws.pullRequests(first)[0]!.afterMerge).toBeUndefined();
    expect(ws.pullRequests(second)[0]!.afterMerge).toBe(STEP);
  });

  it("takes no step from a hand-back that is not done, from a peer's review, or with no ticket", async () => {
    const key = await ticket("review");
    const number = await opened(key);
    await handedBack(key, { status: "blocked" });
    await handedBack(key, { kind: "review" });
    await handedBack(key, { afterMerge: "" });
    await ws.heard({
      type: "agent.handed_back",
      at: clock.now().toISOString(),
      actor: { kind: "agent", id: "sam" },
      subject: {},
      data: { status: "done", afterMerge: STEP },
    });

    expect(ws.pullRequests(number)[0]!.afterMerge).toBeUndefined();
    await merge(number);
    expect(passed()).toEqual([undefined]);
  });

  it("keeps a ticket whose step is under way out of the board sweep, and lists it once nothing is", async () => {
    const key = await ticket("review", "u-sam");
    const number = await opened(key);
    await handedBack(key, {});
    await merge(number);
    const item = await store.enqueue({
      person: "sam",
      kind: "merged",
      title: `merged: #${number}`,
      trigger: "automation",
      subject: { type: "pr", ref: ws.prSubject({ repo: REPO, number }) },
    });

    const swept = async () => {
      await ws.refreshWorkers();
      clock.advance(HOUR);
      await ws.followMerges();
      const sweeps = seen.filter((e) => e.type === "board.stale");
      return sweeps.at(-1)?.data["tickets"] as { ticket: string; reason: string }[];
    };

    expect(await swept()).toEqual([]);
    await store.updateItem(item.id, { status: "done" });
    expect((await swept()).map((t) => [t.ticket, t.reason])).toEqual([[key, "prs_finished"]]);
  });
});
