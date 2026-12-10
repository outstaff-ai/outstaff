import { initiativeApproval, policyOn } from "@outstaff/core";
import type { PipelineEvent } from "@outstaff/policy";
import type { Capacity, CapacityOptions, CapacityVia } from "./office-capacity.types.js";
import { CHAT_KIND } from "./scheduler/index.js";
import type { WorkItem } from "./store/types.js";
import type { InitiativeProposal } from "./workstate/index.js";

/** Where the office keeps when it last woke the PM for capacity, across restarts. */
const MARK = "capacity";

const DAY = 24 * 60 * 60 * 1000;
const BUSY = new Set(["queued", "active"]);

/** Statuses of an item that ran: it finished, waits or is blocked. */
const RAN = new Set(["done", "waiting", "blocked"]);

/** Rounds that are not work: the PM's own looks at the board and the backlog, and chat sessions. */
const NOT_WORK = new Set(["capacity", "reconcile", "unblock", "initiative_done", CHAT_KIND]);

/** Whether the person ran work (not a look at the board or a chat) since the mark. */
const workedSince = (items: WorkItem[], person: string, mark: string | undefined) =>
  items.some(
    (i) =>
      i.person === person &&
      !NOT_WORK.has(i.kind) &&
      RAN.has(i.status) &&
      (mark === undefined || i.updatedAt > mark),
  );

/** The most of each list the PM's instruction carries. */
const LISTED = 20;

/**
 * Decision 0032: when an agent that worked goes idle with nothing ready, or the board sweep finds agents idle, and the
 * backlog has a ticket that can start, the office raises `agent.idle` of kind `capacity` once, and
 * `idle_capacity_to_pm` wakes the PM with what may start, the initiatives a human could start next and what she
 * proposed lately. Not again until an agent has worked since.
 */
export function createCapacity(opts: CapacityOptions): Capacity {
  const { team, store, workState, pipeline, clock, logger } = opts;
  const agents = team.people.map((p) => p.handle);
  const hasPm = team.people.some((p) => p.role === "pm" || p.extends?.includes("pm"));

  const markOf = async () =>
    ((await store.getSubject(MARK, "last"))?.data as { at?: string } | undefined)?.at;

  const idle = (items: WorkItem[], person: string) =>
    !items.some((i) => i.person === person && BUSY.has(i.status) && i.kind !== CHAT_KIND) &&
    workState.readyTickets(person).every((t) => t.silencedAt);

  /** Who the team's capacity is noticed for, by how it was noticed. */
  const whoIsIdle = async (people: string[], via: CapacityVia) => {
    const items = await opts.store.listItems();
    const mark = await markOf();
    if (via === "idle") {
      return people.find((p) => idle(items, p) && workedSince(items, p, mark));
    }

    const open = mark === undefined || agents.some((p) => workedSince(items, p, mark));
    return open ? agents.find((p) => idle(items, p)) : undefined;
  };

  /** The PM's proposals within `repropose_days`, each with its ticket read again and whether a human approved it. */
  const recentProposals = async () => {
    const days = team.policies?.backlog.repropose_days ?? 7;
    const since = new Date(clock.now().getTime() - days * DAY).toISOString();
    const recent = (await workState.proposals()).filter((p) => p.at >= since);
    for (const p of recent) {
      await workState.refreshTicket(p.ticket);
    }

    return recent.map((p) => ({
      ...p,
      approved: initiativeApproval(workState, p.ticket).ok,
    }));
  };

  const raise = async (person: string, via: CapacityVia) => {
    const before = workState.backlog();
    // Nothing in the backlog: no proposal to read again from the tracker.
    const empty = before.startable.length + before.candidates.length === 0;
    const proposed = empty ? [] : await recentProposals();
    // Reading the proposals again may have found a milestone a human made active.
    const { startable, candidates } = empty ? before : workState.backlog();
    const waiting = (key: string) => proposed.some((p) => p.key === key && !p.approved);
    const open = candidates.filter((c) => !waiting(c.key));
    const anchor = startable[0]?.ticket ?? open[0]?.tickets[0];
    if (empty) {
      logger.debug(`capacity: ${person} is idle, and nothing in the backlog can start`);
      return;
    }

    // The office looked: not again until an agent has worked since, whether or not the PM has something to do.
    const at = clock.now().toISOString();
    await store.upsertSubject(MARK, "last", { at });
    if (!anchor) {
      logger.debug(`capacity: ${person} is idle, and the backlog waits on what the PM proposed`);
      return;
    }

    const event: PipelineEvent = {
      id: `office:capacity:${person}:${at}`,
      type: "agent.idle",
      at,
      subject: { ticket: anchor },
      actor: { kind: "agent", id: person },
      data: {
        kind: "capacity",
        via,
        startable: startable.slice(0, LISTED),
        candidates: open.slice(0, LISTED),
        proposed: proposed.slice(-LISTED).map(outcomeOf),
      },
    };

    logger.info(`capacity: ${person} is idle (${via}): waking the PM on ${anchor}`);
    await pipeline.judge(event);
  };

  return {
    async check(people, via) {
      if (!hasPm || !policyOn(team.policies, "backlog.capacity")) {
        return;
      }

      const person = await whoIsIdle([...people], via);
      if (person) {
        await raise(person, via);
      }
    },
  };
}

/** A proposal as the PM's instruction lists it: approved, or still waiting for a human. */
const outcomeOf = ({ approved, ...p }: InitiativeProposal & { approved: boolean }) => ({
  ...p,
  outcome: approved ? "approved" : "not approved",
});
