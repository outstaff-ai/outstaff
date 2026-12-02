import type { Level, LevelModels } from "./types.js";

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

/**
 * Why a runtime adapter cannot run a person at `level`, or undefined when it maps the level to a model. There is no
 * fallback to another level: an unmapped level is an error wherever the runtime is resolved.
 */
export function unmappedLevel(
  adapter: string,
  models: LevelModels | undefined,
  level: Level,
): string | undefined {
  if (models?.[level]) {
    return undefined;
  }

  const mapped = LEVELS.filter((l) => models?.[l]);
  const has = mapped.length ? `it maps ${mapped.join(", ")}` : "it maps no levels";
  return `The runtime adapter "${adapter}" has no model for level "${level}"; ${has}.`;
}
