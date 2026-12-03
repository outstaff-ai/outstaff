import type { WorkflowEvent } from "@outstaff/core";
import type { RefreshCtx } from "./core.types.js";

/** A blocked ticket a human's answer settles: who holds it, the agent who worked on it, and why it is listed. */
export interface DecidedTicket {
  ticket: string;

  /** Who it is assigned to, by the work state's id. */
  holder?: string;

  /** The agent blocked on it, else the one who last worked on it: whom it goes back to. */
  agent?: string;

  /** `named in the answer`, `blocked by ACME-1`, or `parent of ACME-1`. */
  why: string;
}

/** What the office remembers of the latest decision given for a ticket, for the board sweep. */
export interface TicketDecision {
  /** Where it was given: the comment, document or message. */
  url?: string;
  at: string;
}

/** Wakes the PM, through `ticket.decision_given`, when a trusted human answers what blocked tickets wait on. */
export interface Decisions {
  /**
   * A trusted human's ticket comment, document comment or chat message: raises it for the tickets it settles. A
   * `Decision:` comment on a ticket, by a trusted human or an agent, is kept as the ticket's decision, for the board
   * sweep.
   */
  onAnswer(ctx: RefreshCtx, event: WorkflowEvent): Promise<void>;
}
