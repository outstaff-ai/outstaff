import { describe, expect, it } from "vitest";
import { capacity, parseCapacity } from "#/capacity.js";
import { type Action, ticketComment } from "#/scripts.js";

const base = {
  itemId: "w9",
  kind: "capacity",
  title: "capacity: SHOP-90 Show the points balance",
  ticket: "SHOP-90",
  journal: "",
  feedback: [],
  conventionFiles: [],
};

/** The capacity instruction as the office renders it, with its three lists. */
const instruction = (startable: string, candidates: string) =>
  [
    "- 2026-12-08T10:00:00Z office: The team has capacity: sam is idle and nothing is ready for it. Look at the backlog as `process/capacity.md` says.",
    "Backlog tickets of approved initiatives that may start now:",
    startable,
    "Initiatives no human approved yet that are not fully blocked (their tickets that may start):",
    candidates,
    "What you proposed lately (do not propose these again unless a human asks):",
    "none",
    "When some may start, assign each by role and move it to ready.",
  ].join("\n");

/** Plays a script, answering each tool call by its name, and returns the calls and the final message. */
async function play(
  script: AsyncGenerator<Action, string, string>,
  answers: Record<string, string> = {},
) {
  const tools: { tool: string; input: Record<string, unknown> }[] = [];
  let step = await script.next();
  while (!step.done) {
    const a = step.value;
    if (a.type === "tool") {
      tools.push({ tool: a.tool, input: a.input });
    }

    step = await script.next(a.type === "tool" ? (answers[a.tool] ?? "") : "");
  }

  return { tools, text: step.value };
}

describe("the PM's capacity round", () => {
  it("reads the lists of the instruction", () => {
    const parsed = parseCapacity(
      instruction(
        "- SHOP-90: Show the points balance (milestone Loyalty points (4), nobody holds it)\n- SHOP-91: Earn points (milestone Loyalty points (4), with sam)",
        "- milestone Wish lists (5): SHOP-92, SHOP-93",
      ),
    );

    expect(parsed).toEqual({
      capacity: {
        startable: [{ ticket: "SHOP-90" }, { ticket: "SHOP-91", assignee: "sam" }],
        candidates: [{ label: "milestone Wish lists (5)", tickets: ["SHOP-92", "SHOP-93"] }],
      },
    });

    expect(parseCapacity("Work item w1 (assigned): SHOP-1 Something")).toEqual({});
  });

  it("starts approved work for a developer and says so", async () => {
    const r = await play(
      capacity({
        ...base,
        ...parseCapacity(
          instruction(
            "- SHOP-90: Show the points balance (milestone Loyalty points (4), nobody holds it)",
            "- milestone Wish lists (5): SHOP-92",
          ),
        ),
      }),
    );

    expect(r.tools.map((t) => [t.tool, t.input["key"], t.input["to"]])).toEqual([
      ["ticket_assign", "SHOP-90", "role:developer"],
      ["ticket_move", "SHOP-90", "ready"],
      ["ticket_comment", "SHOP-90", undefined],
    ]);
  });

  it("proposes the next initiative with nothing approved, and moves nothing", async () => {
    const r = await play(
      capacity({
        ...base,
        ...parseCapacity(instruction("none", "- milestone Wish lists (5): SHOP-92")),
      }),
    );

    expect(r.tools).toHaveLength(1);
    expect(r.tools[0]!.tool).toBe("ticket_comment");
    expect(r.tools[0]!.input["key"]).toBe("SHOP-92");
    expect(String(r.tools[0]!.input["body"])).toMatch(
      /^Proposal: start Wish lists next: SHOP-92 .* @ada-admin please approve/,
    );
  });

  it("starts the milestone and its ticket on the human's approval", async () => {
    const r = await play(
      ticketComment({
        ...base,
        kind: "ticket_comment",
        ticket: "SHOP-92",
        backlog: true,
        answersAsker: true,
        feedback: [{ kind: "ticket_comment", body: "Approved: start Wish lists.", threads: [] }],
      }),
      { milestone_list: "- 5 [planned] Wish lists: 1 open ticket" },
    );

    expect(r.tools.map((t) => t.tool)).toEqual([
      "milestone_list",
      "milestone_status",
      "ticket_assign",
      "ticket_move",
      "ticket_comment",
      "handback",
    ]);

    expect(r.tools[1]!.input).toEqual({ id: "5", to: "active" });
  });
});
