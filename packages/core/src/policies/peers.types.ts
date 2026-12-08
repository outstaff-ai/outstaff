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

  /**
   * `policies.review.paths`: a glob over the changed paths, mapped to the roles that also review the files it matches,
   * each of them.
   */
  paths: Readonly<Record<string, readonly string[]>>;

  /** The team's agents with a code host identity, in team order, each with the repositories it can read. */
  reviewers: readonly PeerReviewer[];

  /** `policies.review.max_rounds`: how many rounds a teammate reviews a pull request without approving it. */
  maxRounds: number;
}

/** A role asked to review a pull request because it changes paths of its (`policies.review.paths`). */
export interface PathReview {
  role: string;

  /** The changed paths its globs match, in the pull request's order. */
  files: readonly string[];
}
