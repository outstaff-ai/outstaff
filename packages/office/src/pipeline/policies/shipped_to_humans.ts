import { definePolicy, type PolicyContext, type Proposal } from "@outstaff/policy";
import { drop } from "./notice-of.js";

/** The word the PM's summary of a finished initiative starts with (decision 0040). */
const SHIPPED = "Shipped:";

const strings = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x !== "") : [];

/**
 * Whom the summary goes to: the humans it mentions, who approved the initiative as far as the office knows; else every
 * trusted human the team file lists, by their tracker identity where they have one.
 */
function readersOf(ctx: PolicyContext): string[] {
  const mentioned = strings(ctx.event.data["mentionedHumans"]);
  if (mentioned.length > 0) {
    return mentioned;
  }

  return (ctx.options.humans ?? []).map((h) => h.identities.tracker ?? h.name);
}

export const policy = definePolicy({
  id: "shipped_to_humans",
  summary:
    "The PM's `Shipped:` comment on a ticket, her summary of a finished initiative (decision 0040), goes to the humans it mentions in chat, as a direct message from her with the ticket linked after it: the trusted humans who approved the initiative, as far as the office knows. When it mentions no one, it goes to every trusted human the team file lists. Anyone else's comment, or one that does not start with `Shipped:`, sends nothing.",
  on: ["ticket.commented"],
  when: { all: [{ actor_kind: "agent" }, { body_starts_with: SHIPPED }] },
  decides:
    "notify in chat, as the PM, each human the `Shipped:` comment mentions, else every trusted human listed, with the comment's text and the ticket",
  decide(event, ctx): Proposal[] {
    const pm = ctx.state.personForRole("pm");
    if (event.actor.id !== pm || !ctx.ticket) {
      return drop(`${event.actor.id} is not the team's PM`);
    }

    const readers = readersOf(ctx);
    if (readers.length === 0) {
      return drop("the summary mentions no one, and the team file lists no trusted human");
    }

    const ticket = ctx.ticket;
    const text = String(event.data["body"]).trimStart().slice(SHIPPED.length).trim();
    return readers.map((human): Proposal => ({
      type: "notify",
      as: pm,
      human,
      need: "shipped",
      ticket,
      text,
      reason: `${pm} summarised what an initiative shipped, on ${ticket}`,
    }));
  },
});
