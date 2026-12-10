/** A backlog ticket of an approved initiative that nothing blocks: the PM may move it to ready. */
export interface StartableTicket {
  ticket: string;
  title: string;

  /** Who holds it, by the work state's id; nobody when absent. */
  assignee?: string;

  /** Its initiative in words: `milestone Checkout (7)` or `parent ACME-20`. */
  initiative: string;
}

/**
 * An initiative no human approved yet that is not fully blocked: at least one of its backlog tickets can start. `key`
 * is `milestone:<id>` for a milestone, else `ticket:<key>` for a parent ticket or a ticket in no initiative.
 */
export interface CandidateInitiative {
  key: string;

  /** In words: `milestone Wish lists (8)`, `parent ACME-30` or `ticket ACME-31`. */
  label: string;

  /** Its backlog tickets that nothing blocks. */
  tickets: string[];
}

/** The backlog as the PM's capacity round looks at it, from the work state's records. */
export interface BacklogView {
  startable: StartableTicket[];
  candidates: CandidateInitiative[];
}

/** An initiative the PM proposed to a trusted human (a `Proposal:` comment on one of its tickets). */
export interface InitiativeProposal {
  /** As `CandidateInitiative.key`. */
  key: string;
  label: string;

  /** The ticket the proposal was written on. */
  ticket: string;

  /** When the office read it (ISO-8601). */
  at: string;
  url?: string;

  /** The humans it mentions, as tracker events name them: those asked to approve it. */
  to?: string[];
}
