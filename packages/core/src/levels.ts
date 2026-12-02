import type { Level } from "./types.js";

/**
 * The levels a person can hold, lowest first. Runtime-neutral: a level never names a model,
 * and each runtime adapter maps it to one of its own. Never reorder; add new ones in place.
 */
export const LEVELS = ["junior", "mid", "senior", "principal"] as const;

const rank = (level: Level): number => LEVELS.indexOf(level);

/** Negative when `a` is below `b`, zero when equal, positive when above. */
export const compareLevels = (a: Level, b: Level): number => rank(a) - rank(b);

/** The given levels that are at or below `level`, lowest first: what a person at `level` includes. */
export const levelsUpTo = (level: Level, offered: readonly Level[]): Level[] =>
  LEVELS.filter((l) => offered.includes(l) && compareLevels(l, level) <= 0);
