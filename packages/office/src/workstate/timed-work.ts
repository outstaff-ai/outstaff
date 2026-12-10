import type { BlockNudges } from "./block-nudges.types.js";
import type { MergeCheckOps, WorkstateCore } from "./core.types.js";
import { createMergeChecks } from "./merge-checks.js";
import { createReminders } from "./reminders.js";
import { createSweep } from "./sweep.js";

/**
 * What the work state does on the office's poll: follow the merges' checks, sweep the board when it is due, and
 * remind a human of a question that waited on them long enough.
 */
export function createTimedWork(
  core: WorkstateCore,
  nudges: Pick<BlockNudges, "nudge">,
): MergeCheckOps {
  const merges = createMergeChecks(core, nudges);
  const sweep = createSweep(core);
  const reminders = createReminders(core);
  return {
    async followMerges(ctx) {
      await merges.followMerges(ctx);
      await sweep.sweepIfDue(ctx);
      await reminders.remindIfDue(ctx);
    },
  };
}
