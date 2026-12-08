import type { RestPull, ThreadNode } from "@outstaff/integration.vcs.github";
import type { GithubStore, Mergeability, StoredPull, StoredThread } from "./types.js";

/** Where the stand-in's links point. */
export const WEB = "https://github.example";

export const NOT_FOUND = { status: 404, body: { message: "Not Found" } };
export const UNAUTHORIZED = { status: 401, body: { message: "Bad credentials" } };

export const pullUrl = (s: GithubStore, n: number) =>
  `${WEB}/${s.repo.owner}/${s.repo.name}/pull/${n}`;

/** Adds an event to the feed, newest first. */
export function emit(
  s: GithubStore,
  type: string,
  actor: string,
  payload: Record<string, unknown>,
) {
  s.events.unshift({
    id: String(++s.counters.eventId),
    type,
    actor: { login: actor },
    created_at: s.now(),
    payload,
  });
}

export const etag = (s: GithubStore) => `W/"${s.counters.eventId}"`;

export const nextSeq = (s: GithubStore) => ++s.counters.seq;

export const touch = (s: GithubStore, pr: StoredPull) => void (pr.updatedAt = s.now());

/** The pull request a route parameter names. */
export const pullOf = (s: GithubStore, n: string | number | undefined): StoredPull | undefined =>
  s.prs.get(Number(n));

/** The head commit: the branch as it is now, or the last one seen once the branch is gone. */
export const headSha = async (s: GithubStore, pr: StoredPull) =>
  (await s.backend.sha(pr.head.ref)) ?? pr.head.sha;

/** A branch's commit from `heads`, the branches read once for a whole listing, else read now. */
const branchSha = async (s: GithubStore, ref: string, heads?: Record<string, string>) =>
  heads?.[ref] ?? (await s.backend.sha(ref));

const MERGEABLE: Record<Mergeability, Pick<RestPull, "mergeable" | "mergeable_state">> = {
  clean: { mergeable: true, mergeable_state: "clean" },
  conflicting: { mergeable: false, mergeable_state: "dirty" },
  unknown: { mergeable: null, mergeable_state: "unknown" },
};

const CLOSED = { mergeable: null, mergeable_state: "unknown" };

/** A pull request as REST serves it; reading an open one is a read of its mergeability. */
export async function rest(
  s: GithubStore,
  pr: StoredPull,
  heads?: Record<string, string>,
): Promise<RestPull> {
  const sha = (await branchSha(s, pr.head.ref, heads)) ?? pr.head.sha;
  const baseSha = await branchSha(s, pr.base.ref, heads);
  const merge =
    pr.state === "open" ? MERGEABLE[await s.backend.mergeable(pr.base.ref, pr.head.ref)] : CLOSED;

  return {
    number: pr.number,
    node_id: `PR_${pr.number}`,
    title: pr.title,
    body: pr.body,
    user: { login: pr.login },
    head: { ref: pr.head.ref, sha },
    base: { ref: pr.base.ref, ...(baseSha ? { sha: baseSha } : {}) },
    state: pr.state,
    merged: pr.merged,
    merged_at: pr.merged ? pr.updatedAt : null,
    merge_commit_sha: pr.mergeCommitSha ?? null,
    draft: pr.draft,
    requested_reviewers: [...(pr.requested ?? [])].map((login) => ({ login })),
    updated_at: pr.updatedAt,
    auto_merge: pr.auto_merge ?? null,
    ...merge,
  };
}

/** The payload of a `PullRequestEvent`. */
export async function prPayload(s: GithubStore, pr: StoredPull, action: string) {
  return {
    action,
    number: pr.number,
    pull_request: {
      number: pr.number,
      title: pr.title,
      merged: pr.merged,
      head: { ref: pr.head.ref, sha: await headSha(s, pr) },
      base: { ref: pr.base.ref },
    },
  };
}

/** Closes a pull request, merged or not, and announces it. A merge without a commit of its own gets a made-up one. */
export async function closePull(
  s: GithubStore,
  pr: StoredPull,
  actor: string,
  merged: boolean,
  mergeCommit?: string,
) {
  Object.assign(pr, { state: "closed", merged: merged || pr.merged });
  if (merged && !pr.mergeCommitSha) {
    pr.mergeCommitSha = mergeCommit ?? nextSeq(s).toString(16).padStart(40, "c");
  }

  touch(s, pr);
  emit(s, "PullRequestEvent", actor, await prPayload(s, pr, "closed"));
}

/** Merges the head into the base in the repository, then closes the pull request as merged. */
export async function mergePull(s: GithubStore, pr: StoredPull, actor: string, message: string) {
  const commit = await s.backend.merge(pr.base.ref, pr.head.ref, message);
  await closePull(s, pr, actor, true, commit);
}

/** Takes a pull request into the merge queue, which merges it `s.queueDelayMs` later; never, without a delay. */
export function enqueue(s: GithubStore, pr: StoredPull, actor: string) {
  pr.queued = true;
  if (s.queueDelayMs !== undefined) {
    setTimeout(
      () => void mergePull(s, pr, actor, `Merge pull request #${pr.number} (queue)`),
      s.queueDelayMs,
    );
  }
}

/** A thread as GraphQL serves it. GraphQL names an App without the `[bot]` suffix REST adds. */
export const toNode = (s: GithubStore, t: StoredThread): ThreadNode => ({
  id: t.id,
  isResolved: t.resolved,
  path: t.path ?? null,
  line: t.line ?? null,
  originalLine: null,
  comments: {
    nodes: t.comments.map((c) => ({
      id: c.id,
      databaseId: c.databaseId,
      body: c.body,
      createdAt: c.at,
      url: `${pullUrl(s, t.prNumber)}#discussion_r${c.databaseId}`,
      author: {
        login: c.author.replace(/\[bot\]$/, ""),
        __typename: c.author.endsWith("[bot]") ? "Bot" : "User",
      },
    })),
  },
});
