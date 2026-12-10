import { describe, expect, it } from "vitest";
import { definePolicy } from "#/define.js";
import {
  describeProposal,
  formatReplay,
  harnessEvent,
  harnessState,
  replayPolicy,
} from "#/harness.js";
import { OPTS } from "./support.js";

const freeze = definePolicy({
  id: "freeze",
  summary: "test",
  on: ["ticket.assigned"],
  when: { assignee_kind: "agent" },
  instruction: "{{ticket}} waits.",
  decide: (_e, ctx) => [
    ...ctx.wake({ person: "assignee", kind: "assigned" }),
    { type: "suppress", person: "sam", kind: "chat", reason: "frozen" },
  ],
});

describe("replayPolicy", () => {
  it("replays recorded events through the policy as the bus runs it, and formats them for a snapshot", () => {
    const assigned = harnessEvent("ticket.assigned", { subject: { ticket: "ACME-1" } });
    const results = replayPolicy(
      freeze,
      [
        {
          event: assigned,
          world: {
            tickets: { "ACME-1": { status: "ready", assignee: { id: "sam", kind: "agent" } } },
          },
        },
        { event: assigned },
        { event: harnessEvent("pr.merged") },
      ],
      OPTS,
    );

    expect(formatReplay(results)).toBe(
      [
        "ticket.assigned test:ticket.assigned: matched (assignee is agent, wanted agent)",
        "  wake sam (assigned): ACME-1 waits.",
        "  suppress waking sam (chat): frozen",
        "ticket.assigned test:ticket.assigned: no (assignee is none, wanted agent)",
        "pr.merged test:pr.merged: no (listens to ticket.assigned, not pr.merged)",
      ].join("\n"),
    );
  });
});

describe("describeProposal", () => {
  it("puts every kind of proposal in words", () => {
    expect(
      describeProposal({
        type: "wake",
        person: "sam",
        kind: "assigned",
        instruction: "Go.",
        subject: { type: "ticket", ref: "ACME-1" },
        reason: "r",
      }),
    ).toBe("wake sam (assigned) on ticket ACME-1: Go.");

    const move = { op: "move" as const, ticket: "ACME-1", to: "review" as const };
    expect(describeProposal({ type: "act", as: "sam", ops: [move], reason: "r" })).toBe(
      "act for sam: move ACME-1",
    );

    expect(describeProposal({ type: "act", as: "sam", ops: [move], note: "n", reason: "r" })).toBe(
      "act for sam: move ACME-1 (note: n)",
    );

    const onTicket = { op: "comment" as const, on: { ticket: "ACME-2" }, body: "b" };
    const onDoc = { op: "comment" as const, on: { doc: "42" }, body: "b" };
    expect(describeProposal({ type: "act", as: "sam", ops: [onTicket, onDoc], reason: "r" })).toBe(
      "act for sam: comment ACME-2, comment 42",
    );

    expect(describeProposal({ type: "suppress", person: "sam", reason: "frozen" })).toBe(
      "suppress waking sam: frozen",
    );

    expect(describeProposal({ type: "drop", reason: "no" })).toBe("drop: no");
    expect(describeProposal({ type: "error", reason: "threw: boom" })).toBe("error: threw: boom");
    expect(describeProposal({ type: "stop", ticket: "ACME-1", notice: "Stop.", reason: "r" })).toBe(
      "stop the work on ACME-1: Stop.",
    );

    expect(
      describeProposal({
        type: "stop",
        ticket: "ACME-1",
        notice: "Stop.",
        except: ["sam"],
        reason: "r",
      }),
    ).toBe("stop the work on ACME-1 except sam's: Stop.");

    const notice = { type: "notify", as: "sam", human: "ada.admin", need: "review" } as const;
    expect(describeProposal({ ...notice, reason: "r" })).toBe("notify ada.admin as sam (review)");
    expect(
      describeProposal({
        ...notice,
        ticket: "ACME-1",
        prs: [{ ref: "acme/shop#7" }],
        told: true,
        reason: "r",
      }),
    ).toBe("notify ada.admin as sam (review) of ACME-1 with acme/shop#7, told in the chat thread");

    expect(
      describeProposal({
        ...notice,
        as: "priya",
        need: "blocked",
        ticket: "ACME-1",
        question: "sam",
        reason: "r",
      }),
    ).toBe("notify ada.admin as priya (blocked) of ACME-1, linking sam's question");
  });
});

describe("harnessState", () => {
  it("says how busy each agent is from the world's load, none when not listed", () => {
    const state = harnessState({ load: { sam: 2 } });
    expect(state.workload("sam")).toBe(2);
    expect(state.workload("noor")).toBe(0);
    expect(harnessState().workload("sam")).toBe(0);
  });

  it("says which ticket's question waits on a human after an escalation, none when not listed", () => {
    const open = { human: "ada.admin", at: "2026-01-05T09:00:00.000Z" };
    expect(harnessState({ escalated: { "ACME-1": open } }).escalatedTo("ACME-1")).toEqual(open);
    expect(harnessState().escalatedTo("ACME-1")).toBeUndefined();
  });
});
