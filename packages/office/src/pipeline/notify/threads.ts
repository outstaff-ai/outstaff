import type { PrRecord } from "#/workstate/types.js";
import type { NoticeDeskOptions, NoticeGroup, OpenThread } from "./notify.types.js";

/** The most threads a notice lists. */
export const MAX_THREADS = 10;

const refOf = (r: PrRecord) => `${r.ref.repo.owner}/${r.ref.repo.name}#${r.ref.number}`;

/** The unresolved review threads of one pull request, by their first comment. */
async function openOn(
  vcs: NonNullable<NoticeDeskOptions["vcs"]>,
  rec: PrRecord,
): Promise<OpenThread[]> {
  const threads = (await vcs.reviewThreads?.(rec.ref.repo, rec.ref.number)) ?? [];
  return threads
    .filter((t) => !t.resolved && t.comments.length > 0)
    .map((t) => ({
      body: t.comments[0]!.body,
      url: t.comments[0]!.url ?? vcs.links?.thread(rec.ref.repo, rec.ref.number, t.id),
    }));
}

/**
 * The review threads still open on the open pull requests of a notice that waited for a peer review, read when it is
 * sent: after the peer's approval they are its suggestions, at the cap the must-fix threads. None for a notice that
 * waited for no peer, and none (logged) when the code host cannot be read: the notice goes without them.
 */
export async function peerThreads(
  opts: Pick<NoticeDeskOptions, "vcs" | "workState" | "logger">,
  g: NoticeGroup,
): Promise<OpenThread[] | undefined> {
  const vcs = opts.vcs;
  if (!g.peer || !g.ticket || !vcs) {
    return undefined;
  }

  const named = new Set(g.prs.map((p) => p.ref));
  const recs = opts.workState
    .prsOfTicket(g.ticket)
    .filter((r) => r.state === "open" && named.has(refOf(r)));

  try {
    const all = await Promise.all(recs.map((r) => openOn(vcs, r)));
    return all.flat().slice(0, MAX_THREADS);
  } catch (error) {
    opts.logger.warn("notify: could not read the open review threads", {
      ticket: g.ticket,
      error: String(error),
    });

    return undefined;
  }
}
