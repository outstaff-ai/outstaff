import type { AgentStart } from "@outstaff/protocol";
import type { Store } from "#/store/types.js";
import type { AgentStartRecord, LostRecord } from "./lost.types.js";

/** The subject an item's lost runs are kept under, by item id. */
export const LOST_RUNS = "lost_runs";

/** The subject an agent's latest start is kept under, by person. */
export const AGENT_START = "agent_start";

type Subjects = Pick<Store, "getSubject" | "upsertSubject">;

export const readLost = async (store: Subjects, itemId: string) =>
  (await store.getSubject(LOST_RUNS, itemId))?.data as LostRecord | undefined;

export const writeLost = (store: Subjects, itemId: string, record: LostRecord) =>
  store.upsertSubject(LOST_RUNS, itemId, record);

export const readStart = async (store: Subjects, person: string) =>
  (await store.getSubject(AGENT_START, person))?.data as AgentStartRecord | undefined;

/**
 * Records a start of the person's agent, once per process: the first `hello` of a process is its start, a later one a
 * reconnect. A start after an unclean exit is a restart, from which the quiet period counts again. Returns whether it
 * was a start.
 */
export async function recordStart(store: Subjects, person: string, start: AgentStart) {
  const prev = await readStart(store, person);
  if (prev?.at === start.at) {
    return false;
  }

  const restartedAt = start.lastExit ? start.at : prev?.restartedAt;
  const record: AgentStartRecord = {
    at: start.at,
    deployment: start.deployment,
    ...(restartedAt ? { restartedAt } : {}),
    ...(start.lastExit ? { lastExit: start.lastExit } : {}),
  };

  await store.upsertSubject(AGENT_START, person, record);
  return true;
}
