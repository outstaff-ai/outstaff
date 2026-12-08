import type { AgentStart } from "@outstaff/protocol";

/** The container's memory as its cgroup shows it. */
export interface MemorySample {
  /** Bytes in use that the kernel cannot reclaim (the cgroup's `anon`). */
  used: number;

  /** The container's memory limit in bytes; undefined when it has none. */
  limit?: number | undefined;

  /** Processes the kernel killed for memory in the container so far (`oom_kill`). */
  oomKills: number;
}

/** A previous process of the agent that ended without shutting down. */
export interface UncleanExit {
  /** When it was last seen alive (ISO-8601). */
  at: string;
  reason: string;
  oom: boolean;
}

/** What the agent keeps on its home volume about its own process, so the next process can tell how it ended. */
export interface LifeRecord {
  startedAt: string;
  seenAt: string;
  deployment: string;

  /** Set when the process shut down: a record left unclean means it was killed or crashed. */
  clean: boolean;
  memory?: MemorySample | undefined;

  /** `memory.oomKills` when the process started: a later rise means the kernel killed something for memory. */
  oomKillsAtStart?: number | undefined;

  /** The unclean exits of the last week, oldest first. */
  exits: UncleanExit[];
}

export interface LifeOptions {
  /** The agent's home; the record lives on its volume, so it outlives the container. */
  home: string;
  env: NodeJS.ProcessEnv;
  agentVersion: string;
  now?: () => Date;
  hostname?: () => string;

  /** Reads the container's memory; undefined when it cannot be read. Defaults to the cgroup. */
  memory?: () => MemorySample | undefined;
}

/** This process of the agent: how it started, and the record it keeps up to date. */
export interface AgentLife {
  /** Sent with every `hello`. */
  start: AgentStart;

  /** The unclean exits of the last week, oldest first, this start's included. */
  exits: UncleanExit[];

  /** Records that the process is alive, with its memory. Never throws. */
  beat(): void;

  /** Records that the process shut down. Never throws. */
  end(): void;
}
