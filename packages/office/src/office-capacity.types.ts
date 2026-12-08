import type { Logger, TeamConfig } from "@outstaff/core";
import type { PipelineRunner } from "./pipeline/runner.types.js";
import type { Store } from "./store/types.js";
import type { Clock } from "./types.js";
import type { WorkState } from "./workstate/index.js";

export interface CapacityOptions {
  team: Pick<TeamConfig, "people" | "policies">;
  store: Pick<Store, "listItems" | "getSubject" | "upsertSubject">;
  workState: Pick<
    WorkState,
    | "readyTickets"
    | "backlog"
    | "proposals"
    | "refreshTicket"
    | "initiativeOf"
    | "parentOf"
    | "ticketStatus"
  >;
  pipeline: Pick<PipelineRunner, "judge">;
  clock: Clock;
  logger: Logger;
}

/** How the office noticed the team has capacity: an agent going idle, or the periodic board sweep. */
export type CapacityVia = "idle" | "sweep";

/** Wakes the PM, through a capacity `agent.idle`, when the team has capacity (`policies.backlog.capacity`). */
export interface Capacity {
  /**
   * `idle`: the first of these agents that is idle with nothing ready, and worked since the PM was last woken for
   * capacity. `sweep`: the first idle agent of the team, when any agent worked since then, or the PM never was.
   */
  check(people: Iterable<string>, via: CapacityVia): Promise<void>;
}
