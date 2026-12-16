import type { PullRequest } from "@outstaff/core";
import type { PrHanded, PrRecord } from "./pr-record.types.js";

type Reviewed = Pick<PrRecord, "verdicts">;

const verdict = (pr: Reviewed, state: string, human: boolean) =>
  (pr.verdicts ?? []).some((v) => v.state === state && (!human || v.kind === "human"));

/** Someone's request for changes stands: the work is back with its agent. */
export const changesRequested = (pr: Reviewed): boolean => verdict(pr, "changes_requested", false);

/** A trusted human approved it, and no request for changes stands. */
export const approved = (pr: Reviewed): boolean =>
  verdict(pr, "approved", true) && !changesRequested(pr);

/**
 * Since when the pull request waits on a human, and for what: from the read that first found it open, not a draft and
 * with no request for changes standing (`review`), and again from the one that first found it approved (`merge`). The
 * time is the code host's update time on that read, the closest it tells; later reads keep it while the state holds.
 */
export function handedOf(
  pr: Pick<PullRequest, "state" | "draft" | "updatedAt">,
  reviewed: Reviewed,
  prev: PrHanded | undefined,
): PrHanded | undefined {
  if (pr.state !== "open" || pr.draft || changesRequested(reviewed)) {
    return undefined;
  }

  const state = approved(reviewed) ? "merge" : "review";
  return prev?.state === state ? prev : { state, at: pr.updatedAt };
}
