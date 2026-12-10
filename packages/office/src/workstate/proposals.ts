import type { WorkflowEvent } from "@outstaff/core";
import type { WorkstateCore } from "./core.types.js";
import { initiativeKey } from "./backlog.js";
import type { InitiativeProposal } from "./backlog.types.js";
import { personForRole } from "./derive.js";

/** The proposals the PM made, oldest first, in one subject. */
const PROPOSALS = "initiative_proposals";

/** How many are kept: far more than the PM makes within any `repropose_days`. */
const KEEP = 100;

const PROPOSAL = /^\s*Proposal:/;

const text = (v: unknown) => (typeof v === "string" ? v : "");

/** The humans a comment mentions, as tracker events name them (intake's `data.mentionedHumans`). */
const mentioned = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((h): h is string => typeof h === "string" && h !== "") : [];

/**
 * The initiatives the PM proposed to a trusted human (decision 0032): a `Proposal:` comment of the PM's on a ticket
 * records the ticket's initiative, so the PM's next capacity round does not propose it again too soon.
 */
export function createProposals(core: WorkstateCore) {
  const { store, clock, tickets, logger } = core;

  const list = async (): Promise<InitiativeProposal[]> =>
    ((await store.getSubject(PROPOSALS, "all"))?.data as InitiativeProposal[] | undefined) ?? [];

  /** Whether the event is the PM's `Proposal:` comment on a ticket. */
  const byThePm = (event: WorkflowEvent) =>
    event.type === "ticket.commented" &&
    event.actor.kind === "agent" &&
    event.actor.id === personForRole(core, "pm") &&
    PROPOSAL.test(text(event.data["body"]));

  return {
    proposals: list,

    /** Records the PM's `Proposal:` comment on a ticket of an initiative no human approved yet. */
    async noteProposal(event: WorkflowEvent) {
      const rec = event.subject.ticket ? tickets.get(event.subject.ticket) : undefined;
      const of = rec && byThePm(event) ? initiativeKey(core, rec) : undefined;
      if (!rec || !of) {
        return;
      }

      const url = text(event.data["url"]);
      const to = mentioned(event.data["mentionedHumans"]);
      const made: InitiativeProposal = {
        ...of,
        ticket: rec.key,
        at: clock.now().toISOString(),
        ...(url ? { url } : {}),
        ...(to.length > 0 ? { to } : {}),
      };

      await store.upsertSubject(PROPOSALS, "all", [...(await list()), made].slice(-KEEP));
      logger.info(`workstate: the PM proposed ${of.label} on ${rec.key}`);
    },
  };
}
