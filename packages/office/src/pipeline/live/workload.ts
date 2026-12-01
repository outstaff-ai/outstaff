import type { PolicyState } from "@outstaff/policy";
import type { PipelineState } from "#/pipeline/state.types.js";

/** The work state with how busy each agent is: its queued and active work items. */
export const withWorkload = (
  state: Omit<PolicyState, "workload">,
  load: ReadonlyMap<string, number>,
): PipelineState => ({ ...state, workload: (person) => load.get(person) ?? 0 });
