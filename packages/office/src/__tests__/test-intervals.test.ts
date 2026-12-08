import { describe, expect, it } from "vitest";
import { testIntervals } from "#/test-intervals.js";

describe("testIntervals", () => {
  it("reads the poll, tick and refresh intervals, and rejects one that is not a positive whole number", () => {
    expect(testIntervals({})).toEqual({});
    expect(testIntervals({ OUTSTAFF_POLL_INTERVAL_MS: "", OUTSTAFF_TICK_INTERVAL_MS: "" })).toEqual(
      {},
    );

    expect(testIntervals({ OUTSTAFF_POLL_INTERVAL_MS: "1000" })).toEqual({ pollIntervalMs: 1000 });
    expect(testIntervals({ OUTSTAFF_TICK_INTERVAL_MS: "2000" })).toEqual({ tickIntervalMs: 2000 });
    expect(testIntervals({ OUTSTAFF_REFRESH_INTERVAL_MS: "3000" })).toEqual({
      refreshIntervalMs: 3000,
    });

    for (const key of [
      "OUTSTAFF_POLL_INTERVAL_MS",
      "OUTSTAFF_TICK_INTERVAL_MS",
      "OUTSTAFF_REFRESH_INTERVAL_MS",
    ]) {
      for (const bad of ["0", "-5", "1.5", "fast"]) {
        expect(() => testIntervals({ [key]: bad })).toThrow(
          `${key} must be a positive whole number, got "${bad}".`,
        );
      }
    }
  });
});
