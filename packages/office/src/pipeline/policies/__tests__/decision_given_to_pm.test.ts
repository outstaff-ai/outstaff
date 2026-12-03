import type { PipelineEvent } from "@outstaff/policy";
import { describe, expect, it } from "vitest";
import { event, judge, t, traceOf, type World } from "./support.js";

const WORKSTATE = { kind: "automation" as const, id: "workstate" };
const ANSWER = {
  actor: "ada-admin",
  from: "human",
  kind: "doc_comment",
  body: "sure",
  anchorText: "Scope of ACME-3: confirm rescoping it to the dashboard side",
  url: "https://docs.acme.example/plan#c1",
};

/** The work state found that ada-admin's answer settles ACME-3 and ACME-4. */
const given = (
  tickets: unknown = [
    { ticket: "ACME-3", holder: "ada-admin", agent: "sam", why: "named in the answer" },
    { ticket: "ACME-4", why: "blocked by ACME-3" },
  ],
): PipelineEvent =>
  event("ticket.decision_given", {
    subject: { ticket: "ACME-3" },
    actor: WORKSTATE,
    data: { tickets, by: "ada-admin", answer: ANSWER },
  });

const world = (roles: Record<string, string> = { pm: "priya" }): World => ({
  tickets: { "ACME-3": t("blocked", "ada-admin"), "ACME-4": t("blocked", "priya") },
  roles,
});

describe("decision_given_to_pm", () => {
  it("wakes the PM once, with every ticket the answer settles and the answer", () => {
    expect(judge("decision_given_to_pm", given(), world())).toEqual([
      "wake priya (unblock) on ticket ACME-3",
    ]);

    const [wake] = traceOf(given(), world()).decisions;
    expect(wake).toMatchObject({
      type: "wake",
      person: "priya",
      kind: "unblock",
      feedback: [ANSWER],
    });

    expect((wake as { instruction: string }).instruction).toContain(
      "ada-admin answered what these blocked tickets wait on; the answer is below:\n- ACME-3 (with ada-admin, sam worked on it): named in the answer\n- ACME-4: blocked by ACME-3\nApply it",
    );
  });

  it("drops it on a team without a PM, and for an answer that settles nothing", () => {
    expect(judge("decision_given_to_pm", given(), world({}))).toEqual([
      "drop: no PM to apply the decision (no agent plays role:pm)",
    ]);

    expect(judge("decision_given_to_pm", given([]), world())).toEqual([
      "drop: the answer settles no blocked ticket",
    ]);
  });
});
