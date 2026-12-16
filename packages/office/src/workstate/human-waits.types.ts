import type { HumanWaitKind } from "@outstaff/protocol";
import type { PrRef } from "@outstaff/core";
import type { EscalatedQuestion } from "@outstaff/policy";
import type { TicketRecord } from "./types.js";
import type { HumanAsk } from "./waiting.types.js";

/** An open pull request that waits with it. */
export interface WaitingPr {
  /** `host/owner/name#number`, as work items name it. */
  subject: string;
  ref: PrRef;
  title: string;
  url?: string | undefined;

  /** A trusted human approved it, and no request for changes stands. */
  approved: boolean;
}

/** One thing that waits on a human, as the work state derives it from tickets, pull requests and open questions. */
export interface HumanWait {
  waitsFor: HumanWaitKind;

  /** The ticket; absent for an agent's pull request without one. */
  ticket?: TicketRecord | undefined;

  /** Its open pull requests, not drafts. */
  prs: WaitingPr[];

  /** Handle of the agent whose work waits, when known. */
  agent?: string | undefined;

  /** Who it waits on, by tracker or code host identity; empty when any trusted human may act. */
  humans: string[];

  /** Since when it waits (ISO-8601). */
  since: string;

  /** For an answer: the link to the comment that asks, when known. */
  question?: string | undefined;
}

/** The open questions the work state keeps, by ticket. */
export interface QuestionBook {
  escalatedTo(ticket: string): EscalatedQuestion | undefined;
  asksOn(ticket: string): HumanAsk[];
}
