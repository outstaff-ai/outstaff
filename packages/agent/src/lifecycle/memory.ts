import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { MemorySample } from "./types.js";

const CGROUP = "/sys/fs/cgroup";

/** A counter of a cgroup's flat-keyed file (`memory.stat`, `memory.events`), 0 when it is missing. */
const counter = (text: string, key: string) =>
  Number(new RegExp(`^${key} (\\d+)$`, "m").exec(text)?.[1] ?? 0);

/**
 * The container's memory from its cgroup (v2): what is in use that cannot be reclaimed, the limit and how many
 * processes the kernel killed for memory. Undefined where the cgroup cannot be read.
 */
export function readMemory(
  dir = CGROUP,
  read: (path: string) => string = (p) => readFileSync(p, "utf8"),
): MemorySample | undefined {
  try {
    const max = read(join(dir, "memory.max")).trim();
    return {
      used: counter(read(join(dir, "memory.stat")), "anon"),
      limit: max === "max" ? undefined : Number(max),
      oomKills: counter(read(join(dir, "memory.events")), "oom_kill"),
    };
  } catch {
    return undefined;
  }
}
