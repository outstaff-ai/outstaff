import type { ActorKind } from "./types.js";

/** The latest decisive review one reviewer left on a pull request (a comment-only review decides nothing). */
export interface PrVerdict {
  /** Login of a human, handle of an agent. */
  actor: string;
  kind: ActorKind;
  state: "approved" | "changes_requested" | "dismissed";
}

/**
 * An agent's review rounds on a pull request (decision 0030). A round is a review that approves, requests changes or
 * has text; a comment-only review with no text (a reply in a thread) is not one.
 */
export interface PrAgentReview {
  /** The agent's handle. */
  actor: string;

  /** The state of its latest round. */
  state: "approved" | "changes_requested" | "commented" | "dismissed";

  /** How many rounds it reviewed the pull request. */
  rounds: number;
}
