import { eligiblePeers, peerReviewOptions } from "#/policies/peers.js";
import { repoGrant } from "#/permissions/build.js";
import { parseRepoUrl } from "#/ports/repo.js";
import type { ConfigWarning, TeamConfig } from "./types.js";
import { WARNING_CODES } from "./warning-codes.js";

type Person = TeamConfig["people"][number];

/** The repositories the person can open pull requests in that nobody of `roles` can review. */
function unreviewed(config: TeamConfig, person: Person, roles: readonly string[]): string[] {
  const opts = peerReviewOptions(config);
  return config.repos
    .filter((repo) => repoGrant(person, repo) === "write")
    .filter((repo) => {
      const ref = parseRepoUrl(repo.url);
      const key = `${ref.owner}/${ref.name}`.toLowerCase();
      return roles.every((role) => eligiblePeers(opts, role, person.handle, key).length === 0);
    })
    .map((repo) => repo.name);
}

/**
 * Agents whose pull requests `policies.review.peers` asks a peer to review, in repositories where nobody of those
 * roles can: the office then asks no one, and the pull request goes straight to the human review.
 */
export function noPeerReviewer(config: TeamConfig): ConfigWarning[] {
  const peers = peerReviewOptions(config).peers;
  return config.people.flatMap((person, i): ConfigWarning[] => {
    const roles = peers[person.role];
    const repos = roles ? unreviewed(config, person, roles) : [];
    if (!roles || repos.length === 0) {
      return [];
    }

    return [
      {
        path: ["people", i, "role"],
        code: WARNING_CODES.policyReviewNoPeer,
        message: `Nobody can review ${person.handle}'s pull requests in ${repos.join(", ")}: policies.review.peers names ${roles.join(", ")} for ${person.role}, and no agent of those roles other than ${person.handle} has a grant there and an identities.vcs.`,
        consequence: `the office asks no peer to review them, and they go straight to the human review; hire a ${roles[0]}, give one a grant and identities.vcs, or change policies.review.peers.${person.role}.`,
      },
    ];
  });
}
