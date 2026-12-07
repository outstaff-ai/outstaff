import { defined } from "./defined.js";

type Env = Record<string, string | undefined>;

/** A testing knob in milliseconds from the environment: unset, or a positive whole number. */
function knobMs(env: Env, key: string): number | undefined {
  const raw = env[key];
  if (raw === undefined || raw === "") {
    return undefined;
  }

  const ms = Number(raw);
  if (!Number.isInteger(ms) || ms < 1) {
    throw new Error(`${key} must be a positive whole number, got "${raw}".`);
  }

  return ms;
}

/**
 * Testing knobs, so an end-to-end run does not wait seconds for every event; unset for a real team.
 * `OUTSTAFF_POLL_INTERVAL_MS` overrides `office.poll_interval_seconds`, below its minimum too;
 * `OUTSTAFF_TICK_INTERVAL_MS` the minute between the scheduler's ticks, which also send the notices held for checks;
 * and `OUTSTAFF_REFRESH_INTERVAL_MS` the minute between rescans of the open pull requests, which find CI results.
 */
export function testIntervals(env: Env): {
  pollIntervalMs?: number;
  tickIntervalMs?: number;
  refreshIntervalMs?: number;
} {
  return defined({
    pollIntervalMs: knobMs(env, "OUTSTAFF_POLL_INTERVAL_MS"),
    tickIntervalMs: knobMs(env, "OUTSTAFF_TICK_INTERVAL_MS"),
    refreshIntervalMs: knobMs(env, "OUTSTAFF_REFRESH_INTERVAL_MS"),
  });
}
