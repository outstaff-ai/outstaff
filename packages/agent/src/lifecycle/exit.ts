import { humanSize } from "#/home/index.js";
import type { LifeRecord, MemorySample, UncleanExit } from "./types.js";

/** The share of the memory limit in use, when last seen, from which an unclean exit is put down to memory. */
const NEAR_LIMIT = 0.9;

/** Whether the process most likely ran out of memory, and the words for it. */
function memoryCause(
  memory: MemorySample | undefined,
  killsAtStart: number | undefined,
): string | undefined {
  if (!memory) {
    return undefined;
  }

  const { used, limit } = memory;
  if (limit !== undefined && limit > 0 && used / limit >= NEAR_LIMIT) {
    return `out of memory: ${humanSize(used)} of its ${humanSize(limit)} limit in use when last seen`;
  }

  return memory.oomKills > (killsAtStart ?? memory.oomKills)
    ? "out of memory: the kernel killed a process of the container for memory"
    : undefined;
}

/** How the process of a record left unclean ended, as far as it shows. */
export function uncleanExit(prev: LifeRecord): UncleanExit {
  const oom = memoryCause(prev.memory, prev.oomKillsAtStart);
  return {
    at: prev.seenAt,
    reason: oom ?? "stopped without shutting down (killed or crashed)",
    oom: oom !== undefined,
  };
}
