import { gitDataState } from "./git-data-routes.js";
import type { GithubStore, StoredPull } from "./types.js";

/**
 * One pull request as the test driver reads it, at the branch heads in `heads`, read once for all pull requests: the
 * backend answers by commit, so a read that names commits needs no git call for what it answered before.
 */
async function pullState(s: GithubStore, p: StoredPull, heads: Record<string, string>) {
  const { backend } = s;
  const head = heads[p.head.ref] ?? p.head.sha;
  const base = heads[p.base.ref] ?? p.base.ref;
  const open = p.state === "open";
  return {
    number: p.number,
    title: p.title,
    body: p.body,
    author: p.login,
    head: { ref: p.head.ref, sha: head },
    base: { ref: p.base.ref },
    state: p.merged ? "merged" : p.state,
    queued: p.queued === true,
    autoMerge: p.auto_merge != null,
    mergeable: open ? (await backend.mergeable(base, head)) === "clean" : null,
    forcePushes: p.forcePushes,
    commits: await backend.ahead(base, head),
    containsMain: await backend.isAncestor(base, head),
    conversation: [...s.issueComments]
      .filter(([, c]) => c.prNumber === p.number)
      .map(([id, c]) => ({ id, seq: c.seq, author: c.author, body: c.body, at: c.at })),
    reviews: [...s.reviews.values()]
      .filter((v) => v.prNumber === p.number)
      .map((v) => ({
        author: v.author,
        state: v.state,
        body: v.body,
        commitId: v.commitId,
        at: v.at,
      })),
    threads: [...s.threads.values()]
      .filter((t) => t.prNumber === p.number)
      .map((t) => ({
        id: t.id,
        resolved: t.resolved,
        comments: t.comments.map((c) => ({
          id: c.id,
          databaseId: c.databaseId,
          seq: c.seq,
          author: c.author,
          body: c.body,
        })),
      })),
  };
}

/**
 * What the end-to-end driver checks: main, the branches, the reactions, the re-runs, every pull request, and the
 * files of the branches the git data API made (the images of pull requests), by branch.
 */
export async function e2eState(s: GithubStore) {
  const branches = await s.backend.branches();
  return {
    main: branches["main"],
    branches,
    reactions: s.reactions,
    reruns: s.reruns,
    pulls: await Promise.all([...s.prs.values()].map((p) => pullState(s, p, branches))),
    assets: gitDataState(s.git),
  };
}
