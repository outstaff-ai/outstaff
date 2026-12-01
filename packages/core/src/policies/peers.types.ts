/** An agent who can review pull requests: its role, and the repositories it has a grant on. */
export interface PeerReviewer {
  handle: string;
  role: string;

  /** The repositories it has a grant on (read or write), as lowercase `owner/name`. */
  repos: readonly string[];
}

/** What the office needs to pick a peer reviewer: the roles that review each author role, and who can review. */
export interface PeerReviewOptions {
  /** `policies.review.peers`: the author's role, mapped to the roles that review it, in order. */
  peers: Readonly<Record<string, readonly string[]>>;

  /** The team's agents with a code host identity, in team order, each with the repositories it can read. */
  reviewers: readonly PeerReviewer[];

  /** `policies.review.max_rounds`: how many rounds a teammate reviews a pull request without approving it. */
  maxRounds: number;
}
