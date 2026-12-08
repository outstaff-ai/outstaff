/**
 * One review the office asks for on an agent's pull request (decision 0030): by the author's role
 * (`policies.review.peers`), or by the paths it changes (`policies.review.paths`).
 */
export interface ReviewAsk {
  /** The role the office wakes the least busy eligible agent of: one with someone eligible. */
  role: string;

  /** For a review by path: the changed files its globs match, the part the reviewer is asked about. */
  files?: readonly string[];
}
