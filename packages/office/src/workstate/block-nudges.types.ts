import type { RefreshCtx } from "./core.types.js";

/** What happened that a blocked ticket may have waited on: its kind, what it names, and the facts in a line. */
export interface BlockCause {
  kind: "check" | "blocker";
  ref: string;
  why: string;
}

/** Wakes the PM, through `ticket.block_maybe_resolved`, on a blocked ticket something it may wait on happened to. */
export interface BlockNudges {
  /** Raises it on a blocked ticket, at most once per ticket and cause in 24 hours. */
  nudge(ctx: RefreshCtx, key: string, cause: BlockCause): Promise<void>;
}
