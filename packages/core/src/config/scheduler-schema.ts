import { z } from "zod";
import { d } from "./schema-meta.js";

/** What `scheduler.lost_runs` is when the team file says nothing. */
export const DEFAULT_LOST_RUNS = { max_losses: 3, backoff_seconds: [60, 300], quiet_minutes: 60 };

const lostRunsSchema = z
  .strictObject({
    max_losses: z
      .int()
      .min(1)
      .max(20)
      .default(DEFAULT_LOST_RUNS.max_losses)
      .meta(
        d(
          "Runs of one work item lost in a row after which the item is blocked for lost runs and a human is told. Default 3: the third loss blocks.",
        ),
      ),
    backoff_seconds: z
      .array(z.int().min(1).max(86_400))
      .min(1)
      .max(20)
      .default(DEFAULT_LOST_RUNS.backoff_seconds)
      .meta(
        d(
          "How long a work item waits after each lost run before it is offered again: the first entry after the first loss, the second after the second, and the last for every loss after that. Default [60, 300].",
        ),
      ),
    quiet_minutes: z
      .int()
      .min(0)
      .max(10_080)
      .default(DEFAULT_LOST_RUNS.quiet_minutes)
      .meta(
        d(
          "Minutes with no restart of its agent after which an item blocked for lost runs is retried by itself, once for each deployment of the agent's container, while its ticket is still active or in review with the agent. A redeployed container (another image, memory limit, environment or container) retries it at once. 0 turns the quiet retry off. Default 60.",
        ),
      ),
  })
  .default(DEFAULT_LOST_RUNS)
  .meta(
    d(
      "How the office retries a work item whose run was lost: its agent restarted without it (a crash or an out-of-memory kill), or went silent. The item keeps its session and worktree, so the agent picks up where it was.",
    ),
  );

export const schedulerSchema = z
  .strictObject({
    stale_run_after_minutes: z
      .int()
      .min(1)
      .max(1440)
      .optional()
      .meta(
        d(
          "Minutes an active work item may go without a heartbeat from its agent before the office ends its run as stale and queues it again: a run the agent lost, or an offer nobody accepted. A running agent beats every 15 seconds. A stale run counts as a lost run (scheduler.lost_runs). Default 5.",
        ),
      ),
    lost_runs: lostRunsSchema,
  })
  .optional()
  .meta(d("How the office runs the work queue."));
