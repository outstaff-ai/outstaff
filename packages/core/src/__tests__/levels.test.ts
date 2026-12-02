import { describe, expect, it } from "vitest";
import { compareLevels, LEVELS, levelsUpTo } from "#/levels.js";

describe("levels", () => {
  it("are ordered junior < mid < senior < principal", () => {
    expect(LEVELS).toEqual(["junior", "mid", "senior", "principal"]);
    expect(compareLevels("junior", "mid")).toBeLessThan(0);
    expect(compareLevels("principal", "senior")).toBeGreaterThan(0);
    expect(compareLevels("mid", "mid")).toBe(0);
  });

  it("include every offered level up to the given one, lowest first", () => {
    expect(levelsUpTo("senior", ["senior", "mid"])).toEqual(["mid", "senior"]);
    expect(levelsUpTo("mid", ["mid", "senior"])).toEqual(["mid"]);
    expect(levelsUpTo("principal", ["junior", "principal"])).toEqual(["junior", "principal"]);
    expect(levelsUpTo("junior", ["mid"])).toEqual([]);
  });
});
