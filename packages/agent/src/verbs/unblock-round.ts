import { PortError, type Member, type TeamConfig } from "@outstaff/core";
import { mentionsOf } from "./mentions.js";
import type { AgentEnv } from "./types.js";

/** What an unblock round does instead of asking a human itself. */
const ESCALATE_INSTEAD =
  "When only a human can unblock the ticket, hand back blocked (ost handback blocked --message \"<one line: what you checked or propose>\"): the office gives the ticket to the requester and sends them the blocked agent's question from the ticket, linked, with your line, once. The blocked agent's comment already asks them; do not ask again.";

const norm = (s: string | undefined) => s?.toLowerCase();

/** Whether the tracker member is a teammate (an agent of the team), by their tracker identity or handle. */
function isTeammate(team: TeamConfig, member: Member): boolean {
  const names = new Set([norm(member.id), norm(member.username)].filter(Boolean));
  return team.people.some(
    (p) => names.has(norm(p.identities?.tracker)) || names.has(norm(p.handle)),
  );
}

/** Every name a configured human goes by in a mention: their tracker and code-host identities. */
function humanLogins(team: TeamConfig): Set<string> {
  return new Set(
    (team.humans ?? []).flatMap((h) =>
      [h.identities.tracker, h.identities.vcs].flatMap((id) => (id ? [id.toLowerCase()] : [])),
    ),
  );
}

/**
 * An unblock round gives no ticket to a human: the PM's escalation is her blocked hand-back, which the office turns
 * into one assignment and one message with the blocked agent's question (decision 0041).
 */
export function requireNotToHuman(env: AgentEnv, member: Member) {
  if (env.round?.kind !== "unblock" || isTeammate(env.team, member)) {
    return;
  }

  throw new PortError(
    "forbidden",
    `This round is an unblock, so it does not give a ticket to a human. ${ESCALATE_INSTEAD}`,
  );
}

/**
 * An unblock round's comment mentions no human: the blocked agent's comment already asks them, and a second one that
 * addresses them is the same question again (decision 0041). Write a human's name without "@" when you must name them.
 */
export function requireNoHumanMention(env: AgentEnv, body: string) {
  if (env.round?.kind !== "unblock") {
    return;
  }

  const named = mentionsOf(body, [...humanLogins(env.team)]);
  if (named.length > 0) {
    throw new PortError(
      "forbidden",
      `This round is an unblock, so its comments do not address a human (${named.map((n) => `@${n}`).join(", ")}). ${ESCALATE_INSTEAD} A comment for the team (an answer for the blocked agent, a Decision:) names a human without "@".`,
    );
  }
}
