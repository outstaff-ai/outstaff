import type { Logger, WorkflowEvent } from "@outstaff/core";
import type { PipelineRunner } from "./pipeline/runner.types.js";
import type { Store } from "./store/types.js";
import type { Clock } from "./types.js";
import type { WorkState } from "./workstate/index.js";

export interface InitiativesOptions {
  store: Pick<
    Store,
    | "getSubject"
    | "upsertSubject"
    | "listItems"
    | "itemsOfTicket"
    | "listItemRefs"
    | "listRunUsage"
    | "listPeriodRuns"
  >;
  workState: Pick<
    WorkState,
    | "ticket"
    | "ticketStatus"
    | "initiativeOf"
    | "initiativeTickets"
    | "parentOf"
    | "subTickets"
    | "prsOfTicket"
    | "requester"
    | "proposals"
  >;
  pipeline: Pick<PipelineRunner, "judge">;
  clock: Clock;
  logger: Logger;
}

/** An initiative whose tickets are all done or canceled, as far as the office knows (decision 0032). */
export interface FinishedInitiative {
  kind: "milestone" | "parent";

  /** The milestone's id, or the parent ticket's key. */
  id: string;
  title: string;

  /** Its tickets the office knows: the milestone's, or the parent and its sub-tickets. */
  tickets: string[];

  /** The ticket the PM is woken on: the milestone's ticket that closed last, or the parent. */
  anchor: string;
}

/** Wakes the PM, through an `initiative.finished`, when a closed ticket finished an initiative (decision 0040). */
export interface Initiatives {
  /** After a `ticket.closed` is judged: the initiatives its closing finished, each raised once for its tickets. */
  afterEvent(event: WorkflowEvent): Promise<void>;
}
