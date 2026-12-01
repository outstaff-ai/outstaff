import type { PrRecord } from "./types.js";

/** Whether the head commit, or with `base` the base commit too, is not the one the previous record had. */
export const moved = (rec: PrRecord, prev: PrRecord | undefined, base = false) =>
  prev !== undefined &&
  (prev.headSha !== rec.headSha || (base && (prev.baseSha ?? "") !== (rec.baseSha ?? "")));

/**
 * Whether the record reached the value on a commit the previous record did not have it on: it has it, and the
 * previous record did not, or had it on another head (with `base`, another base commit too). A new head whose checks
 * fail before a rescan saw them pending still counts.
 */
export const reached = <K extends "mergeable" | "ci">(
  rec: PrRecord,
  prev: PrRecord | undefined,
  field: K,
  value: PrRecord[K],
  base = false,
) => rec[field] === value && (prev?.[field] !== value || moved(rec, prev, base));

/** The base a conflict is against: the branch, and its commit when the code host reports one. */
export const baseOf = (rec: PrRecord) => ({
  base: rec.baseRef,
  ...(rec.baseSha ? { baseSha: rec.baseSha } : {}),
});
