import type { DoctorCheck } from "@outstaff/core";
import type { UncleanExit } from "./types.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const NAME = "Unclean restarts";

/**
 * The agent's unclean exits in the day before this start: each one lost the runs it had. A warning from the first,
 * naming the last one's cause, with what to do about memory when it ran out.
 */
export function restartsCheck(exits: readonly UncleanExit[], now: Date): DoctorCheck {
  const day = exits.filter((e) => now.getTime() - Date.parse(e.at) < DAY_MS);
  const last = day.at(-1);
  if (!last) {
    return {
      name: NAME,
      status: "ok",
      detail: "No unclean exit in the 24 hours before this start.",
    };
  }

  const times = day.length === 1 ? "once" : `${day.length} times`;
  return {
    name: NAME,
    status: "warn",
    detail: `The agent's process ended without shutting down ${times} in the 24 hours before this start, losing the runs it had; the last time at ${last.at}: ${last.reason}.`,
    fix: last.oom
      ? "Raise the container's memory limit, or give the agent less to run at once; then redeploy it, which retries its work blocked for lost runs."
      : "Look at the container's logs and its platform's events for why it stopped (a kill, a crash, a failed health check).",
  };
}
