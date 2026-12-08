import type { StaticTicket } from "@outstaff/core";
import { describe, expect, it } from "vitest";
import { event, judge, pr, prRef, SAM, t } from "./support.js";

const back = (status: string) =>
  event("agent.handed_back", {
    subject: { ticket: "ACME-1" },
    actor: SAM,
    data: { status, kind: "assigned" },
  });

const world = (status: StaticTicket["status"], assignee: string | undefined = "sam") => ({
  tickets: { "ACME-1": t(status, assignee, { requester: "ada.admin" }) },
});

describe("hand_back_done", () => {
  it("moves the ticket to review and keeps it with the agent, unless the agent moved it to blocked", () => {
    expect(judge("hand_back_done", back("done"), world("active"))).toEqual([
      "act for sam: move ACME-1 to review",
    ]);

    expect(judge("hand_back_done", back("done"), world("blocked"))).toMatchObject({
      failed: { not: {} },
    });
  });

  it("never undoes a hand-over: a ticket the agent gave to someone else during the work stays with them", () => {
    expect(judge("hand_back_done", back("done"), world("ready", "noor"))).toEqual([
      "drop: sam handed ACME-1 over to agent noor during the work, and a hand-back does not undo a hand-over",
    ]);

    expect(judge("hand_back_done", back("done"), world("active", "grace.lead"))).toEqual([
      "drop: sam handed ACME-1 over to human grace.lead during the work, and a hand-back does not undo a hand-over",
    ]);

    // The requester too: the agent gave it to them, so it is theirs, not in review with the agent.
    expect(judge("hand_back_done", back("done"), world("active", "ada.admin"))).toEqual([
      "drop: sam handed ACME-1 over to human ada.admin during the work, and a hand-back does not undo a hand-over",
    ]);
  });

  it("gives an unassigned ticket to the agent, and needs no requester", () => {
    const unassigned = {
      tickets: { "ACME-1": t("active", undefined, { requester: "ada.admin" }) },
    };

    expect(judge("hand_back_done", back("done"), unassigned)).toEqual([
      "act for sam: move ACME-1 to review, assign ACME-1 to agent sam",
    ]);

    expect(
      judge("hand_back_done", back("done"), { tickets: { "ACME-1": t("active", "sam") } }),
    ).toEqual(["act for sam: move ACME-1 to review"]);
  });

  it("takes back a blocked ticket the round found with the human, which the comment's round left alone", () => {
    const resumed = event("agent.handed_back", {
      subject: { ticket: "ACME-1" },
      actor: SAM,
      data: {
        status: "done",
        kind: "ticket_comment",
        before: { status: "blocked", assignee: { id: "ada.admin", kind: "human" } },
      },
    });

    expect(judge("hand_back_done", resumed, world("active", "ada.admin"))).toEqual([
      "act for sam: move ACME-1 to review, assign ACME-1 to agent sam",
    ]);
  });

  it("leaves the ticket alone on a merge round's hand-back: it acts on the pull request, not the ticket", () => {
    const merged = event("agent.handed_back", {
      subject: { ticket: "ACME-1" },
      actor: SAM,
      data: { status: "done", kind: "merge" },
    });

    expect(judge("hand_back_done", merged, world("review"))).toMatchObject({
      failed: { not: {} },
    });
  });

  it("needs a ticket", () => {
    const onPr = event("agent.handed_back", {
      subject: { pr: prRef(9) },
      actor: SAM,
      data: { status: "done", kind: "review_feedback" },
    });

    expect(judge("hand_back_done", onPr, { prs: [pr(9)] })).toEqual([
      "drop: nothing to change: move: the event has no linked ticket; assign: the event has no linked ticket",
    ]);
  });
});
