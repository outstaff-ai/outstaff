import type { ApprovalState, Check, ConditionChecks, Ctx } from "./evaluate.types.js";

/** Statuses of a parent ticket a human started: out of the backlog and not closed. */
const STARTED = new Set(["ready", "active", "review", "blocked"]);

/** The ticket's milestone and parent as the state has them, and whether either says a human started it. */
function initiativeOf(state: ApprovalState, ticket: string) {
  const milestone = state.initiativeOf(ticket);
  const parent = state.parentOf(ticket);
  const status = parent ? (state.ticketStatus(parent) ?? "unknown") : "";
  const read = [
    ...(milestone ? [`milestone ${milestone.title} is ${milestone.status}`] : []),
    ...(parent ? [`parent ${parent} is ${status}`] : []),
  ];

  return { read: read.join(", "), started: milestone?.status === "active" || STARTED.has(status) };
}

/**
 * Whether the ticket's initiative is approved (decision 0032): its milestone is `active`, or its parent ticket is out
 * of the backlog and still open. A ticket in neither is its own initiative, which only a human starts. The detail names
 * what was read.
 */
export function initiativeApproval(state: ApprovalState, ticket: string): Check {
  const { read, started } = initiativeOf(state, ticket);
  if (read === "") {
    return { ok: false, detail: "the ticket is in no initiative: no milestone and no parent" };
  }

  return {
    ok: started,
    detail: `the ticket's initiative is ${started ? "" : "not "}approved: ${read}`,
  };
}

/** The conditions on the ticket's initiative: whether it has a milestone, and whether its initiative is approved. */
export const INITIATIVE_CHECKS: Pick<ConditionChecks, "in_milestone" | "initiative_approved"> = {
  in_milestone: (wanted, ctx) => {
    const milestone = ctx.ticket ? ctx.state.initiativeOf(ctx.ticket) : undefined;
    const shown = milestone ? `milestone ${milestone.title}` : "no milestone";
    return { ok: (milestone !== undefined) === wanted, detail: `ticket in ${shown}` };
  },
  initiative_approved: (wanted, ctx: Ctx) => {
    const found = ctx.ticket
      ? initiativeApproval(ctx.state, ctx.ticket)
      : { ok: false, detail: "no linked ticket" };

    return {
      ok: found.ok === wanted,
      detail: `${found.detail}, wanted ${wanted ? "approved" : "not"}`,
    };
  },
};
