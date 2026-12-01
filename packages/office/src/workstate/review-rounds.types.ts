import type { PrAgentReview } from "@outstaff/core";

/** An agent's review rounds on a pull request: the state of its latest, and the ids of all of them. */
export interface AgentReviewRecord {
  actor: string;
  state: PrAgentReview["state"];

  /** The code host's id of each round, oldest first: a review read twice counts once. */
  ids: string[];
}

/** A round of an agent's review that a `pr.review_submitted` brings: who, its state, and its id on the code host. */
export interface AgentReview {
  actor: string;
  state: AgentReviewRecord["state"];
  id: string;
}
