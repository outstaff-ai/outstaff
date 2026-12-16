import type { WorkstateCore } from "./core.types.js";
import { createAfterMerge } from "./after-merge.js";
import { createEscalated } from "./escalated.js";
import { createSilenced } from "./silenced.js";
import type { HeardEvent } from "./silenced.types.js";
import { createWaiting } from "./waiting.js";

/**
 * What the work state keeps from the events the office judged: the silent hand-backs, who waits on whom, the open
 * escalations, and the step an agent takes once its pull request merges. `waiting` and `escalated` answer for them.
 */
export function createHearing(core: WorkstateCore) {
  const silenced = createSilenced(core);
  const waiting = createWaiting(core);
  const escalated = createEscalated(core);
  const afterMerge = createAfterMerge(core);

  return {
    waiting,
    escalated,
    async load(): Promise<void> {
      await silenced.load();
      await waiting.load();
      await escalated.load();
    },
    async heard(event: HeardEvent): Promise<void> {
      await silenced.heard(event);
      await waiting.heard(event);
      await escalated.heard(event);
      await afterMerge.heard(event);
    },
  };
}
