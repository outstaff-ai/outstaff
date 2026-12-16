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

describe("work state: a blocker's pull request open for review lets the ticket it blocks stack on it", () => {
  let clock: ManualClock;
  let store: Store;
  let tracker: FakeTracker;
  let vcs: FakeVcs;
  let ws: WorkState;
  let seen: WorkflowEvent[];
  let n = 0;

  const build = async (tracked = true) => {
    ws = await createWorkState({
      store,
      ports: { vcs, ...(tracked ? { tracker } : {}) },
      team: teamConfig({
        humans: [{ name: "Dana", identities: { vcs: "dana-acme" } }],
      }),
      clock,
      logger: silent,
    });

    ws.onEvent((e) => void seen.push(e));
  };

  beforeEach(async () => {
    clock = manualClock();
    store = await openStore("sqlite::memory:", { now: () => clock.now() });
    tracker = createFakeTracker({ now: clock.now });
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

  const ticket = async (title: string, status: CanonicalStatus) => {
    const { key } = await tracker.createIssue({ title, body: "", status });
    await apply({ type: "ticket.moved", subject: { ticket: key }, data: {} });
    return key;
  };

  /** A pull request for the ticket, opened, as intake hears it. */
  const opened = async (key: string, o: { draft?: boolean; login?: string } = {}) => {
    const kind = o.login ? ("human" as const) : ("agent" as const);
    const p = await vcs.seed.pullRequest(REPO, {
      author: { login: o.login ?? SAM_BOT, kind },
      title: `${key}: the font`,
      body: `Closes ${key}`,
      head: { ref: `feat/${key}-font`, sha: `sha-${key}` },
      ...(o.draft ? { draft: true } : {}),
    });

    await apply({ type: "pr.opened", subject: { pr: { repo: REPO, number: p.number } }, data: {} });
    return p.number;
  };

  const unblocked = () =>
    seen
      .filter((e) => e.type === "ticket.unblocked")
      .map((e) => ({ ticket: e.subject.ticket, ...e.data }));

  /** Two tickets, the second blocked by the first. */
  const pair = async (status: CanonicalStatus = "blocked") => {
    const blocker = await ticket("Pick the font", "active");
    const blocked = await ticket("Set the font", status);
    await tracker.link(blocker, blocked, "blocks");
    return { blocker, blocked };
  };

  it("raises ticket.unblocked once, with the pull request to stack on, when it opens for review", async () => {
    const { blocker, blocked } = await pair();
    const number = await opened(blocker);

    expect(unblocked()).toMatchObject([
      {
        ticket: blocked,
        blocker,
        blockerTitle: "Pick the font",
        stack: [
          {
            ticket: blocker,
            pr: `git.acme.example/acme/app#${number}`,
            number,
            title: `${blocker}: the font`,
            branch: `feat/${blocker}-font`,
          },
        ],
      },
    ]);

    expect(unblocked()[0]).not.toHaveProperty("closedBy");
    // Read again, a rescan: nothing more.
    await apply({ type: "pr.opened", subject: { pr: { repo: REPO, number } }, data: {} });
    await ws.rescan();
    expect(unblocked()).toHaveLength(1);
  });

  it("keeps the ticket blocked while its blocker has no pull request, or only a draft, and raises it once the draft is ready", async () => {
    const { blocker, blocked } = await pair();
    await apply({ type: "ticket.moved", subject: { ticket: blocker }, data: {} });
    expect(unblocked()).toEqual([]);

    const number = await opened(blocker, { draft: true });
    expect(unblocked()).toEqual([]);

    await vcs.seed.permission(REPO, "sam", "write");
    await vcs.updatePullRequest(REPO, number, { draft: false });
    await apply({ type: "pr.comment", subject: { pr: { repo: REPO, number } }, data: {} });
    expect(unblocked()).toMatchObject([{ ticket: blocked, blocker }]);
  });

  it("waits until every open blocker has one, and counts a closed blocker as done", async () => {
    const { blocker, blocked } = await pair();
    const other = await ticket("Pick the size", "active");
    const done = await ticket("Pick the face", "done");
    await tracker.link(other, blocked, "blocks");
    await tracker.link(done, blocked, "blocks");

    await opened(blocker);
    expect(unblocked()).toEqual([]);

    await opened(other);
    const [raised] = unblocked();
    expect(raised).toMatchObject({ ticket: blocked, blocker: other });
    expect(
      ((raised as Record<string, unknown>)["stack"] as { ticket: string }[]).map((s) => s.ticket),
    ).toEqual([blocker, other]);
  });

  it("raises nothing for a ticket that is not blocked, nor for a stranger's pull request", async () => {
    const { blocker } = await pair("ready");
    await opened(blocker);

    // A pull request of a blocker that is closed already: nothing open is left to stack on.
    const closed = await pair();
    await tracker.transition(closed.blocker, "done");
    await opened(closed.blocker);

    const second = await pair();
    await opened(second.blocker, { login: "stranger" });
    expect(unblocked()).toEqual([]);

    // A trusted human's pull request counts.
    await opened(second.blocker, { login: "Dana-Acme" });
    expect(unblocked()).toMatchObject([{ ticket: second.blocked }]);
  });

  it("raises it for a pull request first seen in a rescan: what can stack is a state, not an event", async () => {
    const { blocker, blocked } = await pair();
    await vcs.seed.pullRequest(REPO, {
      author: { login: SAM_BOT, kind: "agent" },
      title: "The font",
      body: `Closes ${blocker}`,
    });

    await ws.rescan();
    expect(unblocked()).toMatchObject([{ ticket: blocked, blocker }]);
  });

  it("raises nothing between parts of one agent's split: that agent stacks them itself, and a link is for an outcome", async () => {
    const agent = await tracker.seed.member({ name: "Sam", username: "sam", kind: "agent" });
    const mira = await tracker.seed.member({ name: "Mira", username: "mira", kind: "agent" });
    const parent = await ticket("Fonts", "active");
    await tracker.assign(parent, agent.id);
    const { blocker, blocked } = await pair();
    const other = await ticket("Size the font", "blocked");
    await tracker.link(blocker, other, "blocks");
    for (const key of [blocker, blocked, other]) {
      await tracker.setParent!(key, parent);
    }

    await tracker.assign(blocked, agent.id);
    await tracker.assign(other, mira.id);
    await apply({ type: "ticket.moved", subject: { ticket: parent }, data: {} });
    await opened(blocker);
    expect(unblocked().map((e) => e.ticket)).toEqual([other]);
  });

  it("raises nothing without a tracker", async () => {
    await ws.stop();
    await build(false);
    const { blocker } = await pair();
    await opened(blocker);
    expect(unblocked()).toEqual([]);
  });
});
