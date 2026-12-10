import { describe, expect, it } from "vitest";
import { event, judge, OPTS, t, traceOf } from "./support.js";

const PRIYA = { kind: "agent" as const, id: "priya" };
const SAM_AGENT = { kind: "agent" as const, id: "sam" };

/** The PM's unblock round on ACME-1 ended blocked: only a human can unblock it. */
const escalated = (data: Record<string, unknown> = {}) =>
  event("agent.escalated", {
    subject: { ticket: "ACME-1" },
    actor: PRIYA,
    data: { workItem: "w9", kind: "unblock", summary: "Asked nobody: only ada can.", ...data },
  });

/** ACME-1 blocked on sam's question, held by the PM to unblock it, or already with the human. */
const world = (assignee = "priya") => ({
  tickets: {
    "ACME-1": t("blocked", assignee, { requester: "ada.admin", blockedAgent: "sam" }),
  },
  roles: { pm: "priya" },
});

const remind = (human = "ada.admin") =>
  event("ticket.question_waiting", {
    subject: { ticket: "ACME-1" },
    actor: { kind: "automation", id: "workstate" },
    data: { human, since: "2026-12-01T09:00:00.000Z", at: "2026-12-03T09:00:00.000Z" },
  });

describe("the PM's escalation (agent.escalated)", () => {
  it("gives the blocked ticket to the requester, for the PM, with no comment", () => {
    expect(judge("escalated_to_requester", escalated(), world())).toEqual([
      "act for priya: assign ACME-1 to human ada.admin",
    ]);

    const act = traceOf(escalated(), world()).decisions.find(
      (d) => d.policy === "escalated_to_requester",
    );

    expect(act).not.toHaveProperty("note");
  });

  it("tells the human once: the blocked agent's question, linked, and the PM's line, as the PM", () => {
    const decisions = traceOf(
      escalated({
        message: "The approved plan does not settle this.\nOption 1: ...\nOption 2: ...",
      }),
      world(),
    ).decisions;

    const notices = decisions.filter((d) => d.type === "notify");
    expect(notices).toEqual([
      expect.objectContaining({
        policy: "notify_human_on_handoff",
        as: "priya",
        human: "ada.admin",
        need: "blocked",
        ticket: "ACME-1",
        question: "sam",
        // Her first line only: more of her words would restate the question.
        text: "The approved plan does not settle this.",
      }),
    ]);

    expect(decisions.filter((d) => d.type === "wake")).toEqual([]);
  });

  it("caps the PM's line", () => {
    const notice = traceOf(escalated({ message: "x".repeat(500) }), world()).decisions.find(
      (d) => d.type === "notify",
    ) as { text: string };

    expect(notice.text).toHaveLength(200);
  });

  it("sends nothing when the blocked agent told the requester itself", () => {
    expect(judge("notify_human_on_handoff", escalated({ told: true }), world())).toEqual([
      "drop: the blocked agent told ada.admin itself (hand_back.blocked_notify: agent): nothing more",
    ]);

    expect(judge("escalated_to_requester", escalated({ told: true }), world())).toEqual([
      "act for priya: assign ACME-1 to human ada.admin",
    ]);
  });

  it("leaves a ticket already with a human alone", () => {
    expect(judge("escalated_to_requester", escalated(), world("ada.admin"))).toEqual([
      "drop: ACME-1 is with ada.admin, not with priya, who escalated it: it was given on",
    ]);

    expect(judge("notify_human_on_handoff", escalated(), world("ada.admin"))).toEqual([
      "drop: nothing to tell: ACME-1 is with ada.admin, not with priya, who escalated it: it was given on",
    ]);
  });

  it("leaves a ticket the PM gave to an agent in the round alone", () => {
    expect(judge("escalated_to_requester", escalated(), world("sam"))).toEqual([
      "drop: ACME-1 is with sam, not with priya, who escalated it: it was given on",
    ]);

    expect(traceOf(escalated(), world("sam")).decisions.filter((d) => d.type === "notify")).toEqual(
      [],
    );
  });

  it("leaves a ticket with nobody alone, and one with no requester to give it to", () => {
    expect(
      judge("escalated_to_requester", escalated(), { tickets: { "ACME-1": t("blocked") } }),
    ).toEqual(["drop: ACME-1 is with nobody, not with priya, who escalated it: it was given on"]);

    const { fallbackRequester: _none, ...noFallback } = OPTS;
    const unasked = { tickets: { "ACME-1": t("blocked", "priya", { blockedAgent: "sam" }) } };
    expect(judge("notify_human_on_handoff", escalated(), unasked, noFallback)).toEqual([
      "drop: nothing to tell: ACME-1 has no requester to give it to",
    ]);
  });

  it("tells the human with the PM's line alone when no agent is blocked on the ticket", () => {
    const nobody = { tickets: { "ACME-1": t("blocked", "priya", { requester: "ada.admin" }) } };
    const notice = traceOf(escalated({ message: "Needs your pick." }), nobody).decisions.find(
      (d) => d.type === "notify",
    );

    expect(notice).toMatchObject({ need: "blocked", text: "Needs your pick." });
    expect(notice).not.toHaveProperty("question");
  });

  it("asks nothing again for a ticket that waits on another ticket's question", () => {
    const waiting = {
      tickets: {
        "ACME-1": t("blocked", "priya", {
          requester: "ada.admin",
          blockedAgent: "sam",
          openBlockers: ["ACME-9"],
        }),
      },
      roles: { pm: "priya" },
    };

    expect(judge("escalated_to_requester", escalated(), waiting)).toEqual([
      "drop: ACME-1 waits on ACME-9: the question is asked there, once",
    ]);

    expect(traceOf(escalated(), waiting).decisions.filter((d) => d.type === "notify")).toEqual([]);
  });

  it("tells nothing more on the echo of its assignment", () => {
    const echo = event("ticket.assigned", {
      subject: { ticket: "ACME-1" },
      actor: PRIYA,
      data: { echo: "e:escalated_to_requester" },
    });

    expect(traceOf(echo, world("ada.admin")).decisions.filter((d) => d.type === "notify")).toEqual(
      [],
    );
  });
});

describe("a blocked hand-back while the escalated question waits on the human", () => {
  const OPEN = { "ACME-1": { human: "ada.admin", at: "2026-10-05T07:33:00.000Z" } };

  /** sam's next round, started before the human answered, ended blocked again. */
  const again = event("agent.handed_back", {
    subject: { ticket: "ACME-1" },
    actor: SAM_AGENT,
    data: { status: "blocked", kind: "assigned", summary: "Still waits on the choice." },
  });

  const taken = (open?: typeof OPEN) => ({
    tickets: {
      "ACME-1": t("active", "sam", { requester: "ada.admin" }),
    },
    roles: { pm: "priya" },
    ...(open ? { escalated: open } : {}),
  });

  it("gives the ticket back to the human, blocked, with no PM round, note or message", () => {
    expect(judge("hand_back_blocked_to_pm", again, taken(OPEN))).toEqual([
      "act for sam: move ACME-1 to blocked, assign ACME-1 to human ada.admin",
    ]);

    const decisions = traceOf(again, taken(OPEN)).decisions;
    expect(decisions.filter((d) => d.type === "wake")).toEqual([]);
    expect(decisions.filter((d) => d.type === "notify")).toEqual([]);
    expect(decisions.find((d) => d.policy === "hand_back_blocked_to_pm")).not.toHaveProperty(
      "note",
    );
  });

  it("wakes the PM again once the question was answered", () => {
    expect(judge("hand_back_blocked_to_pm", again, taken())).toEqual([
      "act for sam: move ACME-1 to blocked, assign ACME-1 to agent priya",
      "wake priya (unblock) on ticket ACME-1",
    ]);
  });

  it("tells the human nothing again if the PM escalates once more", () => {
    expect(judge("notify_human_on_handoff", escalated(), { ...world(), escalated: OPEN })).toEqual([
      "drop: ada.admin was asked at 2026-10-05T07:33:00.000Z and has not answered: not asked again",
    ]);
  });
});

describe("remind_human_of_question", () => {
  it("reminds the human, as the PM, linking the blocked agent's question", () => {
    const notice = traceOf(remind(), world("ada.admin")).decisions.filter(
      (d) => d.type === "notify",
    );

    expect(notice).toEqual([
      expect.objectContaining({
        policy: "remind_human_of_question",
        as: "priya",
        human: "ada.admin",
        need: "reminder",
        ticket: "ACME-1",
        question: "sam",
      }),
    ]);

    expect(notice[0]).not.toHaveProperty("text");
  });

  it("reminds as the blocked agent on a team without a PM", () => {
    const noPm = { ...world("ada.admin"), roles: {} };
    const notice = traceOf(remind(), noPm).decisions.find((d) => d.type === "notify");
    expect(notice).toMatchObject({ as: "sam", question: "sam" });
  });

  it("leaves a ticket that no longer waits on that human, or with nobody blocked on it", () => {
    expect(judge("remind_human_of_question", remind("bea"), world("ada.admin"))).toEqual([
      "drop: ACME-1 no longer waits on bea",
    ]);

    expect(judge("remind_human_of_question", remind(), world())).toMatchObject({
      failed: {},
    });

    const nobody = { tickets: { "ACME-1": t("blocked", "ada.admin") }, roles: { pm: "priya" } };
    expect(judge("remind_human_of_question", remind(), nobody)).toEqual([
      "drop: no agent is blocked on ACME-1: no question of theirs waits",
    ]);
  });
});
