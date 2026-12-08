import type { AgentStart } from "@outstaff/protocol";
import type { WorkSourceOptions } from "./work-source.types.js";

/** Whether the agent accepted an item the office offered it. */
type AcceptedOf = (id: string) => Promise<boolean>;

/** Why an item the agent is not running goes back to the queue: an offer it never took, or a run it lost, and why. */
function why(accepted: boolean, start: AgentStart | undefined) {
  if (!accepted) {
    return "the agent reconnected without having taken this offer.";
  }

  const exit = start?.lastExit;
  return exit
    ? `the agent restarted without this item running: its previous process ${exit.oom ? "ran " : ""}${exit.reason} (last seen at ${exit.at}).`
    : "the agent reconnected without this item running, so its run was abandoned.";
}

/**
 * Compares the items the office has active for a person with the ones the agent says it runs, when it says hello.
 * The agent's start is recorded first, which retries the work blocked for lost runs when its container was
 * redeployed. An active item the agent does not run (an offer it never took, or a run it lost) is requeued, or
 * blocked once it lost too many runs in a row; one the agent runs and the office does not have active is only logged.
 * Returns the ids the agent carries on with.
 */
export function reconciler(
  opts: Pick<WorkSourceOptions, "store" | "scheduler" | "logger" | "onBlocked">,
  acceptedOf: AcceptedOf,
) {
  const { store, scheduler, logger } = opts;

  /** Requeues an active item the agent is not running; reports it when that blocked it. */
  const requeue = async (id: string, start: AgentStart | undefined) => {
    const abandoned = await scheduler.abandon(id, why(await acceptedOf(id), start));
    if (abandoned?.blocked) {
      await opts.onBlocked?.(abandoned.blocked);
    }
  };

  return async (person: string, running: string[], start?: AgentStart): Promise<string[]> => {
    if (start) {
      await scheduler.agentStarted(person, start);
    }

    const active = await store.listItems({ person, status: "active" });
    const kept = active.filter((i) => running.includes(i.id)).map((i) => i.id);
    for (const item of active.filter((i) => !kept.includes(i.id))) {
      await requeue(item.id, start);
    }

    for (const id of running.filter((r) => !kept.includes(r))) {
      logger?.warn("the agent runs an item the office does not have active", { person, item: id });
    }

    return kept;
  };
}
