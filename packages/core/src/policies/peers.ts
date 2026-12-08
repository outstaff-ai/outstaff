import { DEFAULT_REVIEW_MAX_ROUNDS, DEFAULT_REVIEW_PEERS } from "#/config/policies-work-schema.js";
import type { TeamConfig } from "#/config/types.js";
import { repoGrant } from "#/permissions/build.js";
import { parseRepoUrl } from "#/ports/repo.js";
import type { PathReview, PeerReviewer, PeerReviewOptions } from "./peers.types.js";

export { DEFAULT_REVIEW_MAX_ROUNDS };

type Team = Pick<TeamConfig, "people" | "repos" | "policies">;

/** `policies.review.peers`, or the default when the team file says nothing. */
export const reviewPeers = (
  team: Pick<TeamConfig, "policies">,
): Readonly<Record<string, readonly string[]>> =>
  team.policies?.review.peers ?? DEFAULT_REVIEW_PEERS;

const repoKey = (url: string) => {
  const r = parseRepoUrl(url);
  return `${r.owner}/${r.name}`.toLowerCase();
};

/** The repositories the person has a grant on, as lowercase `owner/name`. */
const reposOf = (team: Team, person: Team["people"][number]) =>
  team.repos.filter((r) => repoGrant(person, r) !== undefined).map((r) => repoKey(r.url));

/**
 * Who can review agents' pull requests, and by whom each role is reviewed. Only agents with `identities.vcs` can
 * review: the review is theirs on the code host.
 */
export function peerReviewOptions(team: Team): PeerReviewOptions {
  return {
    peers: reviewPeers(team),
    paths: team.policies?.review.paths ?? {},
    maxRounds: team.policies?.review.max_rounds ?? DEFAULT_REVIEW_MAX_ROUNDS,
    reviewers: team.people
      .filter((p) => p.identities?.vcs)
      .map((p) => ({ handle: p.handle, role: p.role, repos: reposOf(team, p) })),
  };
}

/** The reviewers of a role who are eligible for the author's pull request in `repo` (lowercase `owner/name`). */
export const eligiblePeers = (
  opts: PeerReviewOptions,
  role: string,
  author: string,
  repo: string,
): PeerReviewer[] =>
  opts.reviewers.filter((r) => r.role === role && r.handle !== author && r.repos.includes(repo));

const GLOB_TOKEN = /\*\*\/|\*\*|\*|\?|[.+^${}()|[\]\\/]/g;

const GLOB_PART: Record<string, string> = {
  "**/": "(?:.*/)?",
  "**": ".*",
  "*": "[^/]*",
  "?": "[^/]",
};

/**
 * A glob over repository paths as a regular expression: `**` any number of folders, `*` and `?` within one folder,
 * dotfiles included; anything else literal.
 */
const globRegex = (glob: string) =>
  new RegExp(`^${glob.replaceAll(GLOB_TOKEN, (t) => GLOB_PART[t] ?? `\\${t}`)}$`);

/**
 * The roles `policies.review.paths` asks to review the pull request's changed files, each once with every file of its
 * globs, in the order the team file first names them.
 */
export function pathReviews(opts: PeerReviewOptions, files: readonly string[]): PathReview[] {
  const byRole = new Map<string, Set<string>>();
  for (const [glob, roles] of Object.entries(opts.paths)) {
    const re = globRegex(glob);
    const hit = files.filter((f) => re.test(f));
    for (const role of hit.length > 0 ? roles : []) {
      byRole.set(role, new Set([...(byRole.get(role) ?? []), ...hit]));
    }
  }

  return [...byRole].map(([role, set]) => ({ role, files: files.filter((f) => set.has(f)) }));
}
