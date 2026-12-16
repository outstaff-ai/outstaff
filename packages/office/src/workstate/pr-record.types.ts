import type { PrRef, PrVerdict } from "@outstaff/core";
import type { MergeChecks } from "./merge-checks.types.js";
import type { AgentReviewRecord } from "./review-rounds.types.js";
import type { CiState } from "./types.js";

/** Since when an open pull request waits on a human, and for what (see `handedOf`). */
export interface PrHanded {
  state: "review" | "merge";
  at: string;
}

export interface PrRecord {
  ref: PrRef;
  title: string;
  url?: string;
  headRef: string;
  headSha: string;
  baseRef: string;

  /** The base commit the code host compares the pull request against, when it reports one. */
  baseSha?: string;
  draft: boolean;
  state: "open" | "closed" | "merged";
  mergeable: "clean" | "conflicting" | "unknown";
  author: { login: string; kind: "human" | "agent" | "bot"; person?: string };
  checks: { name: string; status: "pending" | "success" | "failure" | "neutral" }[];
  ci: CiState;
  unresolvedThreads: number;

  /** State of the latest submitted review, for example "approved" or "changes_requested". */
  review?: string;

  /** Latest decisive review of each reviewer the office trusts (not of untrusted people). */
  verdicts?: PrVerdict[];

  /** The review rounds of each of the team's agents that reviewed it (decision 0030). */
  agentReviews?: AgentReviewRecord[];
  ticket?: string;

  /** The paths it changes as of `headSha`, for an agent's pull request while `policies.review.paths` names any. */
  files?: string[];

  /** Subject ref of the open pull request this one is stacked on. */
  stackedOn?: string;

  /** For a pull request merged into the default branch: the checks on its merge commit. */
  mergeChecks?: MergeChecks;

  /**
   * The step its ticket's agent said it takes on the ticket once the pull request merges (`afterMerge` of a done
   * hand-back): the `pr.merge_checks_passed` of its merge carries it, which keeps the ticket open and wakes the agent.
   */
  afterMerge?: string;

  /**
   * When the code host answered that the pull request is not there or not ours to read (not found or forbidden). It is
   * not refreshed again until an event names it or the host lists it again.
   */
  goneAt?: string;

  /** Since when it waits on a human to review or merge it; absent while it is a draft, closed or back with its agent. */
  handed?: PrHanded;
  updatedAt: string;
}
