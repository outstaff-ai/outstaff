import type { StaticTicket } from "@outstaff/core";
import { describe, expect, it } from "vitest";
import { event, judge, SAM, t, traceOf } from "./support.js";

const ADA_TARGET = { kind: "human", id: "ada.admin" };

const silent = (before: Record<string, unknown> | undefined, status = "silent") =>
  event("agent.handed_back", {
    subject: { ticket: "ACME-1" },
    actor: SAM,
    data: { status, kind: "ticket_comment", ...(before ? { before } : {}) },
  });

const world = (status: StaticTicket["status"], assignee: string | undefined = "sam") => ({
  tickets: { "ACME-1": t(status, assignee, { requester: "ada.admin" }) },
});

describe("hand_back_silent_restores", () => {
  it("puts a ticket the round's start took back to its status and assignee, for the agent", () => {
    expect(
      judge(
        "hand_back_silent_restores",
        silent({ status: "review", assignee: ADA_TARGET }),
        world("active"),
      ),
    ).toEqual(["act for sam: move ACME-1 to review, assign ACME-1 to human ada.admin"]);
  });

  it("unassigns a ticket that had nobody, and leaves a status that was already active", () => {
    expect(
      judge("hand_back_silent_restores", silent({ status: "active" }), world("active")),
    ).toEqual(["act for sam: unassign ACME-1"]);
  });

  it("leaves alone what someone changed during the round, and drops when nothing is left", () => {
    expect(
      judge(
        "hand_back_silent_restores",
        silent({ status: "review", assignee: ADA_TARGET }),
        world("blocked", "grace.lead"),
      ),
    ).toEqual(["drop: nothing the round's start changed on ACME-1 is left to restore"]);

    expect(
      judge(
        "hand_back_silent_restores",
        silent({ status: "review", assignee: ADA_TARGET }),
        world("active", "grace.lead"),
      ),
    ).toEqual(["act for sam: move ACME-1 to review"]);
  });

  it("restores nothing after a round that resumes a blocked ticket: its start left it alone, and the agent's own take stays", () => {
    const found = { status: "blocked", assignee: ADA_TARGET };
    const left =
      "drop: the round resumed ACME-1, which its start left alone: nothing to restore, and what the agent changed stays";

    expect(judge("hand_back_silent_restores", silent(found), world("active"))).toEqual([left]);
    expect(
      judge("hand_back_silent_restores", silent(found), world("blocked", "ada.admin")),
    ).toEqual([left]);

    // An unblock from the dashboard moved it to ready before the round; a closed blocker left it blocked.
    for (const status of ["ready", "blocked"]) {
      const unblocked = event("agent.handed_back", {
        subject: { ticket: "ACME-1" },
        actor: SAM,
        data: { status: "silent", kind: "unblocked", before: { status, assignee: ADA_TARGET } },
      });

      expect(judge("hand_back_silent_restores", unblocked, world("active"))).toEqual([left]);
    }

    // A round queued before the ticket went to the human, blocked: its start left the ticket with them.
    const escalated = { status: "blocked", assignee: ADA_TARGET, escalated: true };
    const assigned = event("agent.handed_back", {
      subject: { ticket: "ACME-1" },
      actor: SAM,
      data: { status: "silent", kind: "assigned", before: escalated },
    });

    expect(judge("hand_back_silent_restores", assigned, world("active"))).toEqual([left]);
  });

  it("restores nothing after a round on a backlog ticket: what the agent did as a human asked stays", () => {
    // A human asked sam on ACME-1, in backlog with them, to take it: sam assigned it to itself and moved it to ready.
    const found = { status: "backlog", assignee: ADA_TARGET };
    expect(judge("hand_back_silent_restores", silent(found), world("ready"))).toEqual([
      "drop: the round found ACME-1 in backlog, which its start left alone: nothing to restore, and what the agent changed stays",
    ]);

    // Work a human asked for in chat took the ticket at its start, so a silent finish puts it back.
    expect(
      judge("hand_back_silent_restores", silent({ ...found, fromChat: true }), world("active")),
    ).toEqual(["act for sam: move ACME-1 to backlog, assign ACME-1 to human ada.admin"]);
  });

  it("keeps a ticket the round found ready active while it waits on work in flight: the idle pull would start it again", () => {
    const inFlight = (before: Record<string, unknown>) =>
      event("agent.handed_back", {
        subject: { ticket: "ACME-1" },
        actor: SAM,
        data: { status: "silent", kind: "assigned", before, waitingOn: ["ACME-2 is in review"] },
      });

    const waits =
      "handed back blocked, but it waits on work in flight (ACME-2 is in review), which is not blocked";

    expect(
      judge(
        "hand_back_silent_restores",
        inFlight({ status: "ready", assignee: SAM }),
        world("active"),
      ),
    ).toEqual([
      `drop: ${waits}: ACME-1 stays active, not back in ready, as it waits on work in flight`,
    ]);

    const traced = traceOf(inFlight({ status: "ready" }), world("active")).policies;
    expect(traced.find((r) => r.policy === "hand_back_silent_restores")?.proposals).toMatchObject([
      {
        type: "act",
        reason: `${waits}: ACME-1 goes back to how the round found it; ACME-1 stays active, not back in ready, as it waits on work in flight`,
      },
    ]);

    // Any other status goes back as before.
    expect(
      judge(
        "hand_back_silent_restores",
        inFlight({ status: "review", assignee: SAM }),
        world("active"),
      ),
    ).toEqual(["act for sam: move ACME-1 to review"]);
  });

  it("leaves a parent kept active for its open sub-tickets as it is", () => {
    expect(
      judge(
        "hand_back_silent_restores",
        silent({ status: "active", assignee: { kind: "agent", id: "sam" } }),
        world("active"),
      ),
    ).toEqual(["drop: nothing the round's start changed on ACME-1 is left to restore"]);
  });

  it("does nothing without a record of the round's start, nor for another status", () => {
    expect(judge("hand_back_silent_restores", silent(undefined), world("active"))).toEqual([
      "drop: the round's start recorded no ticket to restore",
    ]);

    expect(
      judge("hand_back_silent_restores", silent({ status: "review" }, "done"), world("active")),
    ).toMatchObject({ failed: {} });
  });
});
