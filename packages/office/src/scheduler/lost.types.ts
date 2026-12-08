import type { AgentStart } from "@outstaff/protocol";

/** `scheduler.lost_runs` of the team file. */
export interface LostRunPolicy {
  max_losses: number;
  backoff_seconds: number[];
  quiet_minutes: number;
}

/** What the office keeps about an item's lost runs, by item. */
export interface LostRecord {
  /** Whether the item is blocked for lost runs now; a retry clears it. */
  blocked: boolean;

  /** When it was last blocked for lost runs (ISO-8601). */
  blockedAt: string;

  /** The runs lost in a row that blocked it, and why the last one was lost. */
  losses: number;
  cause: string;

  /** The deployment of the agent's container when it was blocked; a start with another one retries it. */
  deployment?: string | undefined;

  /** Whether the quiet period retried it under that deployment already: it does so once per deployment. */
  quietRetried: boolean;

  /** When it was last retried (ISO-8601): the runs lost before it no longer count. */
  retriedAt?: string | undefined;
}

/** The latest start of a person's agent, as its `hello` said. */
export interface AgentStartRecord {
  at: string;
  deployment: string;

  /** The latest start that followed an unclean exit: the quiet period counts from it. */
  restartedAt?: string | undefined;
  lastExit?: AgentStart["lastExit"];
}

/** What a block for lost runs tells the human: how many were lost in a row, the last cause, and the quiet retry. */
export interface LostSummary {
  losses: number;
  cause: string;
  quietMinutes: number;
}
