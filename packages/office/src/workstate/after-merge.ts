import { PEER_REVIEW_KINDS } from "@outstaff/core";
import type { WorkstateCore } from "./core.types.js";
import type { PrRecord } from "./types.js";
import type { HeardEvent } from "./silenced.types.js";

/**
 * Whether the pull request's merge has not passed its checks yet: it is open, or merged with its merge checks still
 * pending or failed (the agent's own merge in the round, or a failed one that may pass later).
 */
const beforeMergePassed = (rec: PrRecord) =>
  !rec.goneAt &&
  (rec.state === "open" || (rec.state === "merged" && rec.mergeChecks?.state !== "passed"));

/** The step a done hand-back on a ticket says comes after the merge; none from a peer's review of the pull request. */
function stepOf(event: HeardEvent): string | undefined {
  const step = event.data["afterMerge"];
  const kind = event.data["kind"];
  const done = event.type === "agent.handed_back" && event.data["status"] === "done";
  const peer = typeof kind === "string" && PEER_REVIEW_KINDS.includes(kind);

  return done && !peer && typeof step === "string" && step !== "" ? step : undefined;
}

/**
 * The step a merge carries: the pull request's own, else that of a merge of its ticket whose checks failed, which a
 * fix that merges takes over.
 */
export function stepAfter(core: Pick<WorkstateCore, "prs">, rec: PrRecord): string | undefined {
  const failed = (p: PrRecord) =>
    p !== rec && p.ticket === rec.ticket && p.mergeChecks?.state === "failed" && !!p.afterMerge;

  return (
    rec.afterMerge ?? (rec.ticket ? [...core.prs.values()].find(failed)?.afterMerge : undefined)
  );
}

/**
 * The step an agent said it takes on its ticket once its pull request merges (`afterMerge` of a done hand-back). It is
 * kept on the ticket's pull requests whose merge has not passed its checks yet, so the `pr.merge_checks_passed` of
 * the next merge carries it (`stepAfter`), and it is gone from the others once one did. A later hand-back that says
 * another step replaces it; one that says none leaves it, as a round on the pull request (its review, its merge) need
 * not repeat it.
 */
export function createAfterMerge(
  core: Pick<WorkstateCore, "prs" | "store" | "clock" | "prSubject">,
) {
  const { prs, store, clock, prSubject } = core;

  /** Sets the step on the ticket's pull requests that `keep` picks, or takes it off them with none. */
  const mark = async (ticket: string, step: string | undefined, keep: (p: PrRecord) => boolean) => {
    for (const [key, rec] of prs) {
      if (rec.ticket !== ticket || !keep(rec) || rec.afterMerge === step) {
        continue;
      }

      const { afterMerge: _gone, ...rest } = rec;
      const updated: PrRecord = {
        ...rest,
        ...(step ? { afterMerge: step } : {}),
        updatedAt: clock.now().toISOString(),
      };

      prs.set(key, updated);
      await store.upsertSubject("pr", key, updated);
    }
  };

  return {
    async heard(event: HeardEvent): Promise<void> {
      const ticket = event.subject.ticket;
      const step = stepOf(event);
      if (ticket && step) {
        await mark(ticket, step, beforeMergePassed);
      } else if (ticket && event.type === "pr.merge_checks_passed" && event.data["afterMerge"]) {
        // The merge took the step to its agent: no later merge of the ticket carries it again. The merged pull request
        // keeps it, as the board sweep reads it while the agent takes the step.
        const merged = event.subject.pr && prSubject(event.subject.pr);
        await mark(ticket, undefined, (p) => prSubject(p.ref) !== merged);
      }
    },
  };
}
