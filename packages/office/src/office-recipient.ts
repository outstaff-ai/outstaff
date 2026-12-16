import { fallbackRequester, PEER_REVIEW_KINDS, policyOn, type TeamConfig } from "@outstaff/core";
import type { ChatOrigin, Recipient } from "@outstaff/protocol";
import { NOT_ON_TICKET } from "./office-handback.js";
import { humanOf } from "./office-requester.js";

type RecipientTeam = Pick<TeamConfig, "humans" | "policies">;

/** The item's ticket and its requester, as the work state last saw them. */
type TicketOf = { key?: string | undefined; requester?: string | undefined };

type TeamHuman = NonNullable<TeamConfig["humans"]>[number];

/**
 * Rounds whose hand-back message reaches no human: a peer's review, a chat session (it does not hand back), and rounds
 * that hand back on no ticket of the requester's. The PM's unblock round does: its escalation sends the requester the
 * first line of her message.
 */
const TELLS_NOBODY = new Set([
  ...PEER_REVIEW_KINDS,
  "chat",
  ...[...NOT_ON_TICKET].filter((k) => k !== "unblock"),
]);

/** Their name in the team file, then their code host and tracker handles and their chat name, each once. */
function recipientOf(name: string, others: (string | undefined)[]): Recipient {
  const handles = [...new Set(others)].filter(
    (h): h is string => h !== undefined && h !== "" && h !== name,
  );

  return { name, handles };
}

const ofHuman = (h: TeamHuman, chatName?: string) =>
  recipientOf(h.name, [h.identities.vcs, h.identities.tracker, chatName]);

/** The human who asked in chat: the team's human with that chat identity, else the name the chat gave. */
function chatRecipient(team: RecipientTeam, requester: ChatOrigin["requester"]) {
  const human = team.humans?.find((h) => h.identities.chat === requester.id);
  if (human) {
    return ofHuman(human, requester.name);
  }

  return requester.name ? recipientOf(requester.name, []) : undefined;
}

/**
 * The requester of the item's ticket, else the team's fallback requester: whom a hand-back on the ticket tells in chat.
 * None without a ticket, or when the team turned the hand-off notice off (`policies.notify_handoff`).
 */
function ticketRecipient(team: RecipientTeam, ticket: TicketOf) {
  const id = ticket.requester ?? fallbackRequester(team);
  if (!ticket.key || !id || !policyOn(team.policies, "notify_handoff")) {
    return undefined;
  }

  const human = humanOf(team, id);
  return human ? ofHuman(human) : recipientOf(id, []);
}

/**
 * The trusted human a round's hand-back message goes to in chat: the requester of the chat thread the item came from,
 * else the requester of its ticket (the team's fallback requester without one). None for a round whose hand-back
 * tells no human (`TELLS_NOBODY`).
 */
export function handBackRecipient(
  team: RecipientTeam,
  kind: string,
  origin: Pick<ChatOrigin, "requester"> | undefined,
  ticket: TicketOf,
): Recipient | undefined {
  if (TELLS_NOBODY.has(kind)) {
    return undefined;
  }

  return origin ? chatRecipient(team, origin.requester) : ticketRecipient(team, ticket);
}
