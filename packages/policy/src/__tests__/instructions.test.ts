import { describe, expect, it } from "vitest";
import {
  INSTRUCTION_VARIABLES,
  instructionProblem,
  instructionVariables,
  renderInstruction,
} from "#/instructions.js";
import { createEvaluationContext } from "@outstaff/core";
import { ctxOf, event, OPTS, pr, prRef, stateOf } from "./support.js";

describe("instruction variables", () => {
  it("names the merge that caused a derived event and what is wrong with the pull request", () => {
    const e = event("pr.conflicted", {
      subject: { pr: prRef(51) },
      data: { cause: { pr: prRef(50), title: "Cart totals" } },
    });

    const vars = instructionVariables(ctxOf(e, { prs: [pr(51)] }), { person: "sam" });
    expect(vars).toMatchObject({
      person: "sam",
      "pr.number": "51",
      "pr.problem": "conflicts with its base branch",
      cause: " after #50 (Cart totals) merged",
      "cause.number": "50",
      "cause.title": "Cart totals",
      "next.ticket": "",
    });

    expect(Object.keys(vars).toSorted()).toEqual([...INSTRUCTION_VARIABLES].toSorted());
  });

  it("says how a ticket.closed closed its ticket, by whom and when", () => {
    const closed = (data: Record<string, unknown>) =>
      instructionVariables(
        ctxOf(event("ticket.closed", { subject: { ticket: "ACME-144" }, data })),
        {},
      );

    expect(
      closed({
        status: "canceled",
        closedBy: { kind: "human", id: "ada" },
        at: "2026-11-02T18:22:16Z",
      }),
    ).toMatchObject({ closed: "canceled", closer: "ada", "closed.at": "18:22 UTC" });

    expect(closed({ status: "done" })).toMatchObject({
      closed: "closed as done",
      closer: "someone",
      "closed.at": "an unknown time",
    });

    expect(
      instructionVariables(
        ctxOf(event("ticket.unblocked", { data: { closedBy: { id: "sam" } } })),
        {},
      ),
    ).toMatchObject({ closer: "sam", closed: "", "closed.at": "" });
  });

  it("leaves what the event does not carry empty", () => {
    const vars = instructionVariables(
      ctxOf(event("agent.idle", { data: { cause: "not a cause" } })),
      {
        next: "ACME-161",
      },
    );

    expect(vars).toMatchObject({
      person: "",
      "doc.title": "",
      "pr.problem": "",
      cause: "",
      "cause.number": "",
      "cause.title": "",
      "next.ticket": "ACME-161",
    });
  });

  it("lists the tickets a decision settles, with who holds each and who worked on it", () => {
    const decided = (
      tickets: unknown,
      type: "ticket.decision_given" | "board.stale" = "ticket.decision_given",
    ) =>
      instructionVariables(
        ctxOf(event(type, { subject: { ticket: "ACME-1" }, data: { tickets } })),
        {},
      ).decided;

    expect(
      decided([
        { ticket: "ACME-1", holder: "ada", agent: "sam", why: "named in the answer" },
        { ticket: "ACME-2", holder: "pia", why: "blocked by ACME-1" },
        { ticket: "ACME-3", agent: "sam", why: "parent of ACME-1" },
        { ticket: "ACME-4" },
        { why: "no ticket" },
        null,
      ]),
    ).toBe(
      "- ACME-1 (with ada, sam worked on it): named in the answer\n- ACME-2 (with pia): blocked by ACME-1\n- ACME-3 (sam worked on it): parent of ACME-1\n- ACME-4: ",
    );

    expect(decided("not a list")).toBe("");
    expect(decided([{ ticket: "ACME-1", why: "x" }], "board.stale")).toBe("");
  });

  it("names the checks that failed on a merge commit, with their links", () => {
    const e = event("pr.merge_checks_failed", {
      subject: { pr: prRef(51) },
      data: {
        failing: [{ name: "deploy", url: "https://ci.acme.example/7" }, { name: "smoke" }, {}],
      },
    });

    expect(instructionVariables(ctxOf(e, { prs: [pr(51)] }), {}).checks).toBe(
      "deploy (https://ci.acme.example/7), smoke",
    );

    expect(instructionVariables(ctxOf(event("pr.merged")), {}).checks).toBe("");
  });

  it("names the requester of the ticket, else the team's first human", () => {
    const e = event("agent.handed_back", { subject: { ticket: "ACME-9" } });
    const asked = { tickets: { "ACME-9": { status: "blocked" as const, requester: "grace" } } };
    expect(instructionVariables(ctxOf(e, asked), {}).requester).toBe("grace");
    expect(instructionVariables(ctxOf(e), {}).requester).toBe("ada.admin");
    expect(instructionVariables(ctxOf(event("agent.idle")), {}).requester).toBe("ada.admin");
    const { fallbackRequester: _, ...noHuman } = OPTS;
    const none = createEvaluationContext(e, stateOf(), noHuman);
    expect(instructionVariables(none, {}).requester).toBe("");
  });

  it("titles a document by the event's title, else its id", () => {
    const titled = event("doc.commented", {
      subject: { doc: "doc-7" },
      data: { title: "Order events" },
    });

    expect(instructionVariables(ctxOf(titled), {})["doc.title"]).toBe("Order events");
    const untitled = event("doc.commented", { subject: { doc: "doc-7" } });
    expect(instructionVariables(ctxOf(untitled), {})["doc.title"]).toBe("doc-7");
  });
});

describe("renderInstruction and instructionProblem", () => {
  it("renders and trims", () => {
    expect(renderInstruction("  Start {{next.ticket}}. ", { "next.ticket": "ACME-1" })).toBe(
      "Start ACME-1.",
    );
  });

  it("finds unknown variables and malformed placeholders", () => {
    expect(instructionProblem("Fix #{{pr.number}}{{cause}}.")).toBeUndefined();
    expect(instructionProblem("Hi {{nobody}} and {{pr.nope}}")).toBe(
      "unknown variable nobody, pr.nope",
    );

    expect(instructionProblem("Hi {{ broken")).toBe("Malformed placeholder; use {{name}}.");
  });
});
