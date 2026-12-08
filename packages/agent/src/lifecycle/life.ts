import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { hostname as osHostname } from "node:os";
import { dirname, join } from "node:path";
import { deploymentOf } from "./deployment.js";
import { uncleanExit } from "./exit.js";
import { readMemory } from "./memory.js";
import type { AgentLife, LifeOptions, LifeRecord, UncleanExit } from "./types.js";

/** How long unclean exits are remembered, and at most how many. */
const KEEP_MS = 7 * 24 * 60 * 60 * 1000;
const KEEP = 20;

/** Where the record lives: in the home volume, which outlives the container. */
export const lifeFile = (home: string) => join(home, ".local", "state", "outstaff", "agent.json");

function readRecord(file: string): LifeRecord | undefined {
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8")) as Partial<LifeRecord>;
    return typeof parsed.seenAt === "string" && Array.isArray(parsed.exits)
      ? (parsed as LifeRecord)
      : undefined;
  } catch {
    return undefined;
  }
}

/** Writes the record whole; a home that cannot be written loses only what the next start can tell. */
function writeRecord(file: string, record: LifeRecord): void {
  try {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(`${file}.tmp`, `${JSON.stringify(record)}\n`);
    renameSync(`${file}.tmp`, file);
  } catch {
    // Nothing to do: the agent works the same without it.
  }
}

/** The exits to remember: the last week's, the newest `KEEP`. */
const recent = (exits: UncleanExit[], now: Date) =>
  exits.filter((e) => now.getTime() - Date.parse(e.at) < KEEP_MS).slice(-KEEP);

/** The exits a new process remembers: the previous process's, and its own end when it did not shut down. */
function exitsAfter(prev: LifeRecord | undefined, now: Date): UncleanExit[] {
  if (!prev) {
    return [];
  }

  return recent(prev.clean ? prev.exits : [...prev.exits, uncleanExit(prev)], now);
}

/** The record a new process starts with: its deployment and memory, and the exits it remembers. */
function firstRecord(opts: LifeOptions, now: Date, prev: LifeRecord | undefined): LifeRecord {
  const sample = (opts.memory ?? readMemory)();
  const at = now.toISOString();
  return {
    startedAt: at,
    seenAt: at,
    deployment: deploymentOf({
      hostname: (opts.hostname ?? osHostname)(),
      agentVersion: opts.agentVersion,
      memoryLimit: sample?.limit,
      env: opts.env,
    }),
    clean: false,
    memory: sample,
    oomKillsAtStart: sample?.oomKills,
    exits: exitsAfter(prev, now),
  };
}

/**
 * Starts the record of this process: reads how the previous one ended (a record it left unclean means it was killed
 * or crashed; how full its memory was says whether it ran out), and from then on keeps the record up to date. The
 * caller beats it while the process runs and ends it on a shutdown.
 */
export function beginLife(opts: LifeOptions): AgentLife {
  const now = opts.now ?? (() => new Date());
  const memory = opts.memory ?? (() => readMemory());
  const file = lifeFile(opts.home);
  const prev = readRecord(file);
  const record = firstRecord(opts, now(), prev);
  const save = (patch: Partial<LifeRecord>) => writeRecord(file, Object.assign(record, patch));
  save({});

  const last = prev && !prev.clean ? uncleanExit(prev) : undefined;
  return {
    start: {
      at: record.startedAt,
      deployment: record.deployment,
      ...(last ? { lastExit: last } : {}),
    },
    exits: record.exits,
    beat: () => save({ seenAt: now().toISOString(), memory: memory() ?? record.memory }),
    end: () => save({ seenAt: now().toISOString(), clean: true }),
  };
}
