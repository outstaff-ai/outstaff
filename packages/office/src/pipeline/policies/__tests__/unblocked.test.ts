import type { StaticTicket } from "@outstaff/core";
import type { PipelineEvent } from "@outstaff/policy";
import { describe, expect, it } from "vitest";
import { ADA, SAM, event, judge, t, traceOf, type World } from "./support.js";

const WORKSTATE = { kind: "automation" as const, id: "workstate" };
const MIRA = { kind: "agent" as const, id: "mira" };

/** ACME-3 was blocked by ACME-2, which was just closed. */
const unblocked = (closedBy?: PipelineEvent["actor"], data: Record<string, unknown> = {}) =>
  event("ticket.unblocked", {
    subject: { ticket: "ACME-3" },
    actor: WORKSTATE,
    data: { blocker: "ACME-2", ...(closedBy ? { closedBy } : {}), ...data },
  });

/** ACME-2's pull request is open for review: ACME-3 can stack on it (decision 0044). */
const STACK = {
  stack: [
    {
      ticket: "ACME-2",
      pr: "git.acme.example/acme/app#12",
      number: 12,
      title: "ACME-2: the font",
      branch: "feat/ACME-2-font",
      url: "https://git.acme.example/acme/app/pull/12",
    },
  ],
};

const world = (
  status: StaticTicket["status"],
  assignee?: string,
  extra: Partial<StaticTicket> = {},
): World => ({ tickets: { "ACME-3": t(status, assignee, extra) } });

/** Every decision, of every policy, in words. */
const decisions = (e: PipelineEvent, w: World) =>
  traceOf(e, w).decisions.map((d) =>
    d.type === "drop"
      ? `drop: ${d.reason}`
      : `${d.policy}: ${d.type} ${"as" in d ? d.as : "person" in d ? d.person : d.ticket}`,
  );

describe("unblocked_to_ready", () => {
  it("moves a ticket with an agent to ready, as that agent, and wakes it naming the blocker", () => {
    expect(judge("unblocked_to_ready", unblocked(ADA), world("blocked", "sam"))).toEqual([
      "act for sam: move ACME-3 to ready",
      "wake sam (assigned) on ticket ACME-3",
    ]);

    const trace = traceOf(unblocked(ADA), world("blocked", "sam"));
    expect(trace.decisions).toMatchObject([
      { type: "act", policy: "unblocked_to_ready", as: "sam" },
      {
        type: "wake",
        policy: "unblocked_to_ready",
        kind: "assigned",
        instruction:
          "ACME-2, which blocked ACME-3, is closed, and no other ticket blocks it. ACME-3 is ready: work on it the way the repository asks.",
      },
    ]);

    expect(trace.decisions[0]).not.toHaveProperty("note");
  });

  it("starts a ticket that was filed blocked, whose assignee was never woken, once its last blocker closes", () => {
    // Filed blocked on ACME-2: no rounds on it and no agent blocked on it. ACME-2 closed, so nothing open blocks it.
    const filed = world("blocked", "sam", { openBlockers: [] });
    expect(judge("unblocked_to_ready", unblocked(ADA), filed)).toEqual([
      "act for sam: move ACME-3 to ready",
      "wake sam (assigned) on ticket ACME-3",
    ]);

    expect(decisions(unblocked(ADA), filed)).toEqual([
      "unblocked_to_ready: act sam",
      "unblocked_to_ready: wake sam",
    ]);
  });

  it("wakes the agent even when that agent closed the blocker itself", () => {
    expect(decisions(unblocked(SAM), world("blocked", "sam"))).toEqual([
      "unblocked_to_ready: act sam",
      "unblocked_to_ready: wake sam",
    ]);
  });

  it("only moves a sub-ticket whose sibling blocked it while the parent is with the same agent: the parent wake wins", () => {
    const sibling = (parentAgent?: string) =>
      unblocked(SAM, { parent: "ACME-1", ...(parentAgent ? { parentAgent } : {}) });

    expect(decisions(sibling("sam"), world("blocked", "sam"))).toEqual([
      "unblocked_to_ready: act sam",
    ]);

    expect(traceOf(sibling("sam"), world("blocked", "sam")).decisions[0]).not.toHaveProperty(
      "note",
    );

    // The parent is with a human, or with another agent: no parent wake for this agent, so this one wakes it.
    for (const w of [sibling(), sibling("mira")]) {
      expect(decisions(w, world("blocked", "sam"))).toEqual([
        "unblocked_to_ready: act sam",
        "unblocked_to_ready: wake sam",
      ]);
    }
  });

  it("acts as the agent who closed the blocker when no agent holds the ticket, and wakes no one", () => {
    for (const w of [world("blocked", "ada.admin"), world("blocked")]) {
      expect(judge("unblocked_to_ready", unblocked(MIRA), w)).toEqual([
        "act for mira: move ACME-3 to ready",
      ]);

      expect(traceOf(unblocked(MIRA), w).decisions[0]).not.toHaveProperty("note");
    }
  });

  it("drops it, saying why, with no agent to act as: never as the office", () => {
    for (const closer of [ADA, undefined]) {
      const [drop] = traceOf(unblocked(closer), world("blocked", "ada.admin")).decisions;
      expect(drop).toMatchObject({ type: "drop" });
      expect(drop?.type === "drop" && drop.reason).toContain("ticket is not assigned to an agent");
    }

    const [byHuman] = traceOf(unblocked(ADA), world("blocked")).decisions;
    expect(byHuman?.type === "drop" && byHuman.reason).toContain(
      "the ticket was closed by a human, not an agent",
    );

    const [byNobody] = traceOf(unblocked(), world("blocked")).decisions;
    expect(byNobody?.type === "drop" && byNobody.reason).toContain(
      "the event names no one who closed the ticket",
    );
  });

  it("leaves a ticket no longer blocked, or one an agent is blocked on, alone", () => {
    expect(judge("unblocked_to_ready", unblocked(ADA), world("ready", "sam"))).toMatchObject({
      failed: { any: [{ ticket_status: ["blocked"] }, expect.anything()] },
    });

    expect(
      judge(
        "unblocked_to_ready",
        unblocked(ADA),
        world("blocked", "ada.admin", { blockedAgent: "sam" }),
      ),
    ).toEqual({ failed: { not: { blocked_agent: true } } });
  });

  it("moves the ticket and wakes its agent with the pull request to stack on, when its blockers' code is open for review", () => {
    const trace = traceOf(unblocked(undefined, STACK), world("blocked", "sam"));
    expect(trace.decisions).toMatchObject([
      { type: "act", policy: "unblocked_to_ready", as: "sam" },
      { type: "wake", policy: "unblocked_to_ready", kind: "assigned" },
    ]);

    const wake = trace.decisions[1];
    const instruction = wake?.type === "wake" ? wake.instruction : "";
    expect(instruction).toContain(
      "What blocks ACME-3 is now code in a pull request open for review, not merged yet: ACME-2's git.acme.example/acme/app#12 (ACME-2: the font), branch `feat/ACME-2-font`, https://git.acme.example/acme/app/pull/12.",
    );

    expect(instruction).toContain("A dependency on code is a stack, not a block");
    expect(instruction).toMatch(/ACME-3 is ready: work on it the way the repository asks\.$/);
  });

  it("does not move a ticket to stack on for nobody: with no agent assigned, a pull request moves nothing", () => {
    const [drop] = traceOf(unblocked(undefined, STACK), world("blocked")).decisions;
    expect(drop?.type === "drop" && drop.reason).toContain(
      "the event names no one who closed the ticket",
    );
  });

  it("drops a close by an untrusted human", () => {
    const trace = traceOf(unblocked(MIRA, { untrusted: true }), world("blocked", "sam"));
    expect(trace.decisions).toMatchObject([{ type: "drop" }]);
  });
});

describe("unblocked_to_blocked_agent", () => {
  const onAgent = world("blocked", "ada.admin", { blockedAgent: "sam", lastWorker: "sam" });

  it("wakes the agent blocked on the ticket to check it, and leaves the ticket where it is", () => {
    expect(decisions(unblocked(ADA), onAgent)).toEqual(["unblocked_to_blocked_agent: wake sam"]);
    expect(traceOf(unblocked(ADA), onAgent).decisions).toMatchObject([
      {
        type: "wake",
        kind: "unblocked",
        instruction:
          "ACME-2, which blocked ACME-3, is closed, and no other ticket blocks it. You handed ACME-3 back as blocked: check whether you can continue now. If so, assign it to yourself, move it to active and continue. Otherwise answer on the ticket what is still missing.",
      },
    ]);
  });

  it("wakes the blocked agent with the pull requests to stack on, and leaves the ticket where it is", () => {
    const two = {
      stack: [
        ...STACK.stack,
        {
          ticket: "ACME-4",
          pr: "git.acme.example/acme/app#13",
          number: 13,
          title: "Size",
          branch: "feat/size",
        },
      ],
    };

    const [wake] = traceOf(unblocked(undefined, two), onAgent).decisions;
    expect(wake).toMatchObject({ type: "wake", kind: "unblocked", person: "sam" });
    expect(wake?.type === "wake" && wake.instruction).toContain(
      "app/pull/12; ACME-4's git.acme.example/acme/app#13 (Size), branch `feat/size`. A dependency on code",
    );
  });

  it("wakes the blocked agent even when it closed the blocker", () => {
    expect(decisions(unblocked(SAM), onAgent)).toEqual(["unblocked_to_blocked_agent: wake sam"]);
  });

  it("is for a ticket an agent is blocked on only", () => {
    expect(judge("unblocked_to_blocked_agent", unblocked(ADA), world("blocked", "sam"))).toEqual({
      failed: { blocked_agent: true },
    });
  });
});
