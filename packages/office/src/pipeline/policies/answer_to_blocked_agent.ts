import {
  definePolicy,
  type ActSpec,
  type PipelineEvent,
  type PolicyContext,
  type Proposal,
} from "@outstaff/policy";
import { BLOCKED_ON_AGENT, HUMAN } from "./conditions.js";
import { acts } from "./spec.js";

/** The kind of the answer's round: the ticket is given back to work on, and its start leaves it as it is. */
const KIND = "unblocked";

/** The wakes the answer replaces: a mention of the agent, and a comment's round on the ticket. */
const REPLACED = ["asked", "ticket_comment"];

const giveBack: ActSpec = {
  as: "blocked_agent",
  ops: [{ assign: "self" }],
  wake: { kind: KIND },
  note: "",
};

/** The names intake resolved in the comment: the agents (`mentions`) or the humans (`mentionedHumans`). */
const named = (event: PipelineEvent, key: "mentions" | "mentionedHumans"): string[] => {
  const found = event.data[key];
  return Array.isArray(found) ? found.filter((n): n is string => typeof n === "string") : [];
};

/** Whether the comment answers the agent: it mentions it, or it mentions no one. */
function answers(event: PipelineEvent, agent: string): boolean {
  const agents = named(event, "mentions");
  return (
    agents.includes(agent) || (agents.length === 0 && named(event, "mentionedHumans").length === 0)
  );
}

/**
 * The wakes the answer makes needless: the blocked agent's mention or comment round, and the comment round of every
 * other agent waiting on the human there that the comment does not mention (the PM who asked them, say), who would
 * only relay it.
 */
function replaced(ctx: PolicyContext, ticket: string, agent: string): Proposal[] {
  const subject = { type: "ticket" as const, ref: ticket };
  const mentioned = named(ctx.event, "mentions");
  const relays = ctx.state
    .waitingOn(ticket, ctx.event.actor.id, ctx.event.at)
    .map((w) => w.agent)
    .filter((a) => a !== agent && !mentioned.includes(a));

  return [
    ...REPLACED.map((kind) => ({
      type: "suppress" as const,
      person: agent,
      subject,
      kind,
      reason: `the comment answers ${agent} on ${ticket}: it is woken once, with the ticket given back`,
    })),
    ...relays.map((person) => ({
      type: "suppress" as const,
      person,
      subject,
      kind: "ticket_comment",
      reason: `the comment answers ${agent}, blocked on ${ticket}, and does not mention ${person}: the answer goes to ${agent} directly`,
    })),
  ];
}

export const policy = definePolicy({
  id: "answer_to_blocked_agent",
  summary:
    "A trusted human's comment on a blocked ticket that waits on a human, answering the agent blocked on it (it mentions that agent, or mentions no one), gives the ticket back to that agent, still blocked, and wakes it once with the comment. The agent's other wakes for the comment (a mention, a comment's round) and the comment rounds of other agents waiting on the human there that it does not mention, such as the PM who asked them, are suppressed: nobody relays the answer. A comment addressed to someone else is left to the other policies.",
  on: ["ticket.commented"],
  when: {
    all: [HUMAN, BLOCKED_ON_AGENT, { ticket_status: ["blocked"] }, { assignee_kind: "human" }],
  },
  instruction:
    "{{actor.id}} answered on {{ticket}}, which you handed back as blocked and which waited on them. The office gave the ticket back to you; it is still blocked. Read their comment: it is a trusted human's answer to what you were blocked on, and it can start the work it confirms. If it unblocks the work, move the ticket to active and continue, also when the work goes on in sub-tickets: the ticket is then their active parent, and yours. Otherwise answer on the ticket what is still missing and hand back blocked. A done or silent hand-back is refused once while the ticket is still blocked.",
  decides: `${acts(giveBack).decides}, when the comment mentions the agent blocked on the ticket or mentions no one; suppress that agent's \`asked\` and \`ticket_comment\` wakes for the comment, and the \`ticket_comment\` wake of each other agent waiting on the human there that it does not mention`,
  decide: (event, ctx) => {
    // `blocked_agent` held, so the event is about a ticket with an agent blocked on it.
    const ticket = ctx.ticket!;
    const agent = ctx.state.blockedAgent(ticket)!;
    if (!answers(event, agent)) {
      return [{ type: "drop", reason: `the comment mentions someone, but not ${agent}` }];
    }

    const proposals = ctx.act(giveBack);
    return proposals.some((p) => p.type === "wake")
      ? [...proposals, ...replaced(ctx, ticket, agent)]
      : proposals;
  },
});
