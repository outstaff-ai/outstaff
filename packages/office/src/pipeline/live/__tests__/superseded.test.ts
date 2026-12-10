import { afterEach, describe, expect, it } from "vitest";
import { manualClock } from "#/clock.js";
import { stoppedWork } from "#/pipeline/live/stop.js";
import { supersededByEscalation } from "#/pipeline/live/superseded.js";
import { ITEM_WOKEN_SUBJECT } from "#/pipeline/live/wake.js";
import { openStore, type Store } from "#/store/index.js";
import type { TicketRecord } from "#/workstate/index.js";

const ON_TICKET = { type: "ticket", ref: "ACME-23" };

let store: Store | undefined;
afterEach(async () => {
  await store?.close();
  store = undefined;
});

/**
 * ACME-23 as the work state has it: blocked and with the human unless told otherwise, and sam's blocked hand-back on it
 * at `blockedAt`.
 */
async function setup() {
  const clock = manualClock("2026-10-05T07:25:08.000Z");
  store = await openStore("sqlite::memory:", { now: () => clock.now() });
  const ticket: TicketRecord = {
    key: "ACME-23",
    title: "Move the team to the new workspace",
    status: "blocked",
    assignee: { id: "ada.admin", kind: "human" },
    labels: [],
    updatedAt: clock.now().toISOString(),
  };

  const state = { blockedAt: undefined as string | undefined };
  const workState = {
    ticket: (key: string) => (key === ticket.key ? ticket : undefined),
    blockedAt: (key: string) => (key === ticket.key ? state.blockedAt : undefined),
  };

  const queue = (kind: string, subject = ON_TICKET) =>
    store!.enqueue({ person: "sam", kind, title: `${kind}: ACME-23`, trigger: "agent", subject });

  return { s: store, clock, ticket, state, workState, queue };
}

describe("supersededByEscalation: a round queued before its ticket went to a human", () => {
  it("drops a round on the ticket when nothing new came for it since the blocked hand-back", async () => {
    const { s, clock, state, workState, queue } = await setup();
    const assigned = await queue("assigned");
    const comment = await queue("ticket_comment");
    clock.advance(60_000);
    // A wake joined the comment's round a minute later; the blocked hand-back came after both.
    await s.upsertSubject(ITEM_WOKEN_SUBJECT, comment.id, { at: clock.now().toISOString() });
    state.blockedAt = "2026-10-05T07:31:52.000Z";

    const why =
      "Dropped as superseded: ACME-23 was handed back as blocked at 2026-10-05T07:31:52.000Z, after this work was queued, and is with ada.admin now; nothing new came for this work since. Their answer wakes the agent again.";

    expect(await supersededByEscalation({ store: s, workState }, assigned)).toBe(why);
    expect(await supersededByEscalation({ store: s, workState }, comment)).toBe(why);
    // The start-time check is where the scheduler hears it.
    expect(await stoppedWork({ store: s, workState })(assigned)).toBe(why);
  });

  it("starts a round something new came for after the hand-back: its start then leaves the ticket alone", async () => {
    const { s, clock, state, workState, queue } = await setup();
    const assigned = await queue("assigned");
    state.blockedAt = "2026-10-05T07:31:52.000Z";
    clock.advance(10 * 60_000);
    await s.upsertSubject(ITEM_WOKEN_SUBJECT, assigned.id, { at: clock.now().toISOString() });

    expect(await supersededByEscalation({ store: s, workState }, assigned)).toBeUndefined();
  });

  it("starts a round queued after the hand-back, or while the ticket is not blocked with a human", async () => {
    const { s, clock, ticket, state, workState, queue } = await setup();
    state.blockedAt = "2026-10-05T07:20:00.000Z";
    const after = await queue("assigned");
    expect(await supersededByEscalation({ store: s, workState }, after)).toBeUndefined();

    clock.advance(1_000);
    state.blockedAt = clock.now().toISOString();
    ticket.assignee = { id: "mira", kind: "agent" };
    expect(await supersededByEscalation({ store: s, workState }, after)).toBeUndefined();

    ticket.assignee = { id: "ada.admin", kind: "human" };
    ticket.status = "active";
    expect(await supersededByEscalation({ store: s, workState }, after)).toBeUndefined();

    // No agent's work blocked it.
    ticket.status = "blocked";
    state.blockedAt = undefined;
    expect(await supersededByEscalation({ store: s, workState }, after)).toBeUndefined();
  });

  it("leaves rounds on the ticket's pull requests and other kinds to start", async () => {
    const { s, state, workState, queue } = await setup();
    const ci = await queue("ci_failed", { type: "pr", ref: "github.com/acme-example/shop#9" });
    const asked = await queue("asked");
    state.blockedAt = "2026-10-05T07:31:52.000Z";

    for (const item of [ci, asked]) {
      expect(await supersededByEscalation({ store: s, workState }, item)).toBeUndefined();
    }
  });
});
