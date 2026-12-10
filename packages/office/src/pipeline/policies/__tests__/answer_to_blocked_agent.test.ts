import type { StaticTicket } from "@outstaff/core";
import type { PipelineEvent, WaitingAgent } from "@outstaff/policy";
import { describe, expect, it } from "vitest";
import { describeOp } from "#/pipeline/describe.js";
import { ADA, SAM, event, judge, t, traceOf, type World } from "./support.js";

const ID = "answer_to_blocked_agent";

/** Sam asked the human on ACME-23 when it blocked; mira, the PM, asked again when she gave it to them. */
const SAM_ASKED: WaitingAgent = { agent: "sam", at: "2026-10-05T07:00:00.000Z" };
const PM_ASKED: WaitingAgent = { agent: "mira", at: "2026-10-05T07:10:00.000Z" };

/** ACME-23, blocked on sam, given to the human by the PM, who waits on them there with sam. */
const escalated = (assignee = "ada.admin", extra: Partial<StaticTicket> = {}): World => ({
  tickets: {
    "ACME-23": t("blocked", assignee, { blockedAgent: "sam", lastWorker: "sam", ...extra }),
  },
  waiting: { "ACME-23": { "ada-admin": [SAM_ASKED, PM_ASKED] } },
});

const answer = (data: Record<string, unknown> = {}, actor: PipelineEvent["actor"] = ADA) =>
  event("ticket.commented", {
    subject: { ticket: "ACME-23" },
    actor,
    data: { body: "Hey @sam, yes, we need to move the team to the new workspace.", ...data },
  });

/** Every wake and act of the event, in words, with the policy that made it. */
const decisions = (e: PipelineEvent, world: World) =>
  traceOf(e, world).decisions.flatMap((d) => {
    if (d.type === "wake") {
      return [`${d.policy}: wake ${d.person} (${d.kind})`];
    }

    return d.type === "act"
      ? [`${d.policy}: act as ${d.as}: ${d.ops.map(describeOp).join(", ")}`]
      : [];
  });

/** The policies whose wakes the aggregation suppressed, with whom they were for. */
const suppressed = (e: PipelineEvent, world: World) =>
  traceOf(e, world).aggregation.flatMap((a) =>
    a.outcome === "suppressed" ? [`${a.policy}: ${a.reason}`] : [],
  );

describe("answer_to_blocked_agent", () => {
  it("gives the ticket back to the agent the answer mentions and wakes it once; the PM relays nothing", () => {
    const e = answer({ mentions: ["sam"] });
    expect(decisions(e, escalated())).toEqual([
      `${ID}: act as sam: assign ACME-23 to agent sam`,
      `${ID}: wake sam (unblocked)`,
    ]);

    expect(suppressed(e, escalated())).toEqual([
      "ticket_comment_to_mentioned_agent: suppressed by ticket_comment_to_waiting_agent: the comment answers what sam asked ada-admin on ACME-23: it is woken for the answer",
      `ticket_comment_to_waiting_agent: suppressed by ${ID}: the comment answers sam on ACME-23: it is woken once, with the ticket given back`,
      `ticket_comment_to_waiting_agent: suppressed by ${ID}: the comment answers sam, blocked on ACME-23, and does not mention mira: the answer goes to sam directly`,
    ]);

    const wake = traceOf(e, escalated()).decisions.find((d) => d.type === "wake")!;
    expect(wake).toMatchObject({
      subject: { type: "ticket", ref: "ACME-23" },
      feedback: [expect.objectContaining({ body: e.data["body"] })],
      instruction:
        "ada-admin answered on ACME-23, which you handed back as blocked and which waited on them. The office gave the ticket back to you; it is still blocked. Read their comment: it is a trusted human's answer to what you were blocked on, and it can start the work it confirms. If it unblocks the work, move the ticket to active and continue, also when the work goes on in sub-tickets: the ticket is then their active parent, and yours. Otherwise answer on the ticket what is still missing and hand back blocked. A done or silent hand-back is refused once while the ticket is still blocked.",
    });

    // The act posts no note: the human's comment is the answer, and nobody restates it.
    expect(traceOf(e, escalated()).decisions.find((d) => d.type === "act")).not.toHaveProperty(
      "note",
    );
  });

  it("takes a comment that mentions no one as the answer to the blocked agent", () => {
    expect(decisions(answer(), escalated())).toEqual([
      `${ID}: act as sam: assign ACME-23 to agent sam`,
      `${ID}: wake sam (unblocked)`,
    ]);

    // No one waits on the human: the comment's round of the blocked agent is the one it replaces.
    expect(suppressed(answer(), { ...escalated(), waiting: {} })).toEqual([
      `ticket_comment_to_blocked_agent: suppressed by ${ID}: the comment answers sam on ACME-23: it is woken once, with the ticket given back`,
    ]);
  });

  it("wakes the PM as well when the answer mentions her too", () => {
    expect(decisions(answer({ mentions: ["sam", "mira"] }), escalated())).toEqual([
      "ticket_comment_to_waiting_agent: wake mira (ticket_comment)",
      `${ID}: act as sam: assign ACME-23 to agent sam`,
      `${ID}: wake sam (unblocked)`,
    ]);
  });

  it("leaves a comment addressed to someone else to the other policies", () => {
    const toPm = answer({ mentions: ["mira"] });
    expect(judge(ID, toPm, escalated())).toEqual([
      "drop: the comment mentions someone, but not sam",
    ]);

    // Both waited on the human: the comment answers each of them as before, and the ticket stays with the human.
    expect(decisions(toPm, escalated())).toEqual([
      "ticket_comment_to_waiting_agent: wake sam (ticket_comment)",
      "ticket_comment_to_waiting_agent: wake mira (ticket_comment)",
    ]);

    const toHuman = answer({ mentionedHumans: ["grace-lead"] });
    expect(judge(ID, toHuman, escalated())).toEqual([
      "drop: the comment mentions someone, but not sam",
    ]);
  });

  it("acts only on a trusted human's comment on a blocked ticket with a human and an agent blocked on it", () => {
    expect(judge(ID, answer({}, SAM), escalated())).toEqual({ failed: { actor_kind: "human" } });
    expect(judge(ID, answer(), escalated("mira"))).toEqual({
      failed: { assignee_kind: "human" },
    });

    expect(
      judge(ID, answer(), {
        tickets: { "ACME-23": t("blocked", "ada.admin", { lastWorker: "sam" }) },
      }),
    ).toEqual({ failed: { blocked_agent: true } });

    expect(
      judge(ID, answer(), {
        tickets: { "ACME-23": t("review", "ada.admin", { blockedAgent: "sam" }) },
      }),
    ).toEqual({ failed: { ticket_status: ["blocked"] } });
  });

  it("suppresses nothing when the blocked agent is not on the team to be woken", () => {
    const world = escalated("ada.admin", { blockedAgent: "zed" });
    expect(judge(ID, answer({ mentions: ["zed"] }), world)).toEqual([
      "drop: no agent to act for: zed (blocked_agent) is not an agent on the team",
    ]);

    expect(suppressed(answer({ mentions: ["zed"] }), world)).toEqual([]);
  });
});
