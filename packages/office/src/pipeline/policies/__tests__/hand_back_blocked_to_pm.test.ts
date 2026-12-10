import type { StaticTicket } from "@outstaff/core";
import { describe, expect, it } from "vitest";
import { event, judge, SAM, t, traceOf } from "./support.js";

const back = (status: string, actor = SAM) =>
  event("agent.handed_back", {
    subject: { ticket: "ACME-1" },
    actor,
    data: { status, kind: "assigned", summary: "Stopped: the staging credentials are missing." },
  });

const world = (
  status: StaticTicket["status"],
  assignee = "sam",
  roles: Record<string, string> = { pm: "priya" },
) => ({
  tickets: { "ACME-1": t(status, assignee, { requester: "ada.admin" }) },
  roles,
});

describe("hand_back_blocked_to_pm", () => {
  it("moves the ticket to blocked and gives it to the PM, for the agent, then wakes the PM to unblock it", () => {
    expect(judge("hand_back_blocked_to_pm", back("blocked"), world("active"))).toEqual([
      "act for sam: move ACME-1 to blocked, assign ACME-1 to agent priya",
      "wake priya (unblock) on ticket ACME-1",
    ]);

    expect(judge("hand_back_blocked_to_pm", back("done"), world("blocked"))).toEqual([
      "act for sam: assign ACME-1 to agent priya",
      "wake priya (unblock) on ticket ACME-1",
    ]);
  });

  it("posts no note, and tells the PM who is blocked, on what, and whom to ask", () => {
    const decisions = traceOf(back("blocked"), world("active")).decisions.filter(
      (d) => d.policy === "hand_back_blocked_to_pm",
    );

    expect(decisions).toMatchObject([
      { type: "act", as: "sam" },
      {
        type: "wake",
        person: "priya",
        instruction: expect.stringContaining(
          "sam handed ACME-1 back as blocked, and it is assigned to you to unblock.",
        ),
        feedback: [
          {
            actor: "sam",
            kind: "blocked",
            body: "Stopped: the staging credentials are missing.",
          },
        ],
      },
    ]);

    expect(decisions[0]).not.toHaveProperty("note");
    const wake = decisions[1] as { instruction: string };
    expect(wake.instruction).toContain("assign it back to sam");
    expect(wake.instruction).toContain("hand back blocked");
    expect(wake.instruction).toContain("the office gives the ticket to the requester, ada.admin");
  });

  it("gives the office's reason when it took a second silent hand-back as blocked", () => {
    const why =
      "sam handed ACME-1 back silent at 2026-10-05T07:00:00.000Z, and again with nothing from anyone else on it since: taking it as blocked";

    const again = event("agent.handed_back", {
      subject: { ticket: "ACME-1" },
      actor: SAM,
      data: { status: "blocked", kind: "assigned", silentAgain: why },
    });

    const decisions = traceOf(again, world("active")).policies.find(
      (r) => r.policy === "hand_back_blocked_to_pm",
    )?.proposals;

    expect(decisions).toMatchObject([
      { type: "act", reason: why },
      { type: "wake", reason: why },
    ]);
  });

  it("still wakes the PM when the ticket is already blocked and with them", () => {
    expect(judge("hand_back_blocked_to_pm", back("blocked"), world("blocked", "priya"))).toEqual([
      "drop: nothing to change: move: ACME-1 is already blocked; assign: ACME-1 is already assigned to priya",
      "wake priya (unblock) on ticket ACME-1",
    ]);
  });

  it("never undoes a hand-over to someone other than the PM: no move, no assignment and no unblock wake", () => {
    expect(judge("hand_back_blocked_to_pm", back("blocked"), world("active", "noor"))).toEqual([
      "drop: sam handed ACME-1 over to agent noor during the work, and a hand-back does not undo a hand-over",
    ]);
  });

  it("takes a ticket still with whom a comment's round found it blocked as not handed over: the agent gave it to nobody", () => {
    const comment = (kind: string) =>
      event("agent.handed_back", {
        subject: { ticket: "ACME-1" },
        actor: SAM,
        data: {
          status: "blocked",
          kind,
          before: { status: "blocked", assignee: { kind: "human", id: "grace.lead" } },
        },
      });

    expect(
      judge("hand_back_blocked_to_pm", comment("ticket_comment"), world("blocked", "grace.lead")),
    ).toEqual([
      "act for sam: assign ACME-1 to agent priya",
      "wake priya (unblock) on ticket ACME-1",
    ]);

    // Another round's start took the ticket, so finding it with the human again means the agent gave it to them.
    expect(
      judge("hand_back_blocked_to_pm", comment("assigned"), world("blocked", "grace.lead")),
    ).toEqual([
      "drop: sam handed ACME-1 over to human grace.lead during the work, and a hand-back does not undo a hand-over",
    ]);

    // Unless the round was queued before the ticket went to the human: its start left it with them.
    const escalated = event("agent.handed_back", {
      subject: { ticket: "ACME-1" },
      actor: SAM,
      data: {
        status: "blocked",
        kind: "assigned",
        before: {
          status: "blocked",
          assignee: { kind: "human", id: "grace.lead" },
          escalated: true,
        },
      },
    });

    expect(judge("hand_back_blocked_to_pm", escalated, world("blocked", "grace.lead"))).toEqual([
      "act for sam: assign ACME-1 to agent priya",
      "wake priya (unblock) on ticket ACME-1",
    ]);
  });

  it("leaves the ticket to hand_back_blocked when the team has no PM or the PM is the blocked agent", () => {
    expect(judge("hand_back_blocked_to_pm", back("blocked"), world("active", "sam", {}))).toEqual([
      "drop: no PM to unblock it (no agent plays role:pm): hand_back_blocked gives it to the requester",
    ]);

    const priya = { kind: "agent" as const, id: "priya" };
    expect(
      judge("hand_back_blocked_to_pm", back("blocked", priya), world("active", "priya")),
    ).toEqual([
      "drop: no PM to unblock it (the blocked agent, priya, is the team's PM): hand_back_blocked gives it to the requester",
    ]);
  });

  it("does not listen to a hand-back that is neither blocked nor done on a blocked ticket", () => {
    expect(judge("hand_back_blocked_to_pm", back("waiting"), world("active"))).toMatchObject({
      failed: { any: expect.any(Array) },
    });
  });
});
