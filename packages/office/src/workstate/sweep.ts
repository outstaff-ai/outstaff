import type { WorkflowEvent } from "@outstaff/core";
import type { RefreshCtx, WorkstateCore } from "./core.types.js";
import { TICKET_DECISION, waitsOnHuman } from "./decisions.js";
import type { TicketDecision } from "./decisions.types.js";
import { closeMootBlocked } from "./moot-blocked.js";
import { findStale } from "./stale.js";
import type { StaleTicket } from "./stale.types.js";
import { recordSynthetic, WORKSTATE_ACTOR } from "./synthetic.js";
import type { TicketRecord } from "./types.js";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const SWEEP = "reconcile";
const SEEN = "reconcile_seen";

/** `2h`, `30m` or `0.5m` in milliseconds; undefined for `off`. */
export function everyMs(every: string): number | undefined {
  const m = /^(\d+(?:\.\d+)?)([mh])$/.exec(every);
  return m ? Number(m[1]) * (m[2] === "h" ? HOUR : MINUTE) : undefined;
}

/** The ticket, listed for the decision given since it was blocked; nothing when none was. */
function decidedEntry(t: TicketRecord, d: TicketDecision | undefined): StaleTicket | undefined {
  if (!d || Date.parse(d.at) < Date.parse(t.statusSince ?? t.updatedAt)) {
    return undefined;
  }

  const who = t.assignee?.id ?? "nobody";
  return {
    ticket: t.key,
    status: "blocked",
    assignee: who,
    reason: "decided",
    facts: `a decision for it was given since it was blocked, and it is still with ${who}${d.url ? `: ${d.url}` : ""}`,
  };
}

/**
 * The blocked tickets waiting on a human for which a decision was given since they were blocked: a trusted human's answer
 * that named them, or a `Decision:` comment on them. Read from the store for those tickets only.
 */
async function decided(core: WorkstateCore): Promise<StaleTicket[]> {
  const out: StaleTicket[] = [];
  for (const t of [...core.tickets.values()].filter((x) => waitsOnHuman(core, x))) {
    const d = (await core.store.getSubject(TICKET_DECISION, t.key))?.data as
      | TicketDecision
      | undefined;

    const entry = decidedEntry(t, d);
    if (entry) {
      out.push(entry);
    }
  }

  return out;
}

/**
 * The periodic board sweep, run with the merge follow-up on the office's poll: every `policies.reconcile.every` (the
 * first one that long after the office first ran it), it lists the open tickets out of step with the facts and raises
 * `board.stale` with them, an empty list included, so each sweep is traced. A ticket is listed again for the same
 * reason only after a day. It first closes the blocked and waiting work items whose ticket or pull request is closed
 * already (a waiting item on a merged pull request, for example), which no event will close any more; that wakes no one.
 */
export function createSweep(core: WorkstateCore) {
  const { store, clock, logger, team } = core;
  const settings = team.policies?.reconcile;
  const every = everyMs(settings?.every ?? "2h");
  const staleMs = (settings?.stale_hours ?? 48) * HOUR;

  /** Not listed for the same reason in the last day; remembered in the store, so across restarts. */
  const fresh = async (found: StaleTicket[], now: Date) => {
    const out: StaleTicket[] = [];
    for (const f of found) {
      const id = `${f.ticket}|${f.reason}`;
      const at = ((await store.getSubject(SEEN, id))?.data as { at?: string } | undefined)?.at;
      if (!at || now.getTime() - Date.parse(at) >= DAY) {
        out.push(f);
        await store.upsertSubject(SEEN, id, { at: now.toISOString() });
      }
    }

    return out;
  };

  /** Whether a sweep is due now; the first call only starts the clock. */
  const due = async (now: Date) => {
    const last = ((await store.getSubject(SWEEP, "last"))?.data as { at?: string } | undefined)?.at;
    if (last && now.getTime() - Date.parse(last) < every!) {
      return false;
    }

    await store.upsertSubject(SWEEP, "last", { at: now.toISOString() });
    return last !== undefined;
  };

  return {
    async sweepIfDue(ctx: RefreshCtx) {
      const now = clock.now();
      if (every === undefined || !(await due(now))) {
        return;
      }

      await closeMootBlocked(core, { found: "The board sweep found it." });
      await closeMootBlocked(core, { found: "The board sweep found it.", status: "waiting" });
      // A ticket listed for a decision is not listed for another reason in the same sweep.
      const settled = await fresh(await decided(core), now);
      const keys = new Set(settled.map((t) => t.ticket));
      const others = findStale(core, now, staleMs).filter((t) => !keys.has(t.ticket));
      const found = [...(await fresh(others, now)), ...settled];
      logger.info(`workstate: the board sweep found ${found.length} ticket(s) out of step`);
      // Raised when it finds nothing too, so every sweep is traced; the policy wakes no one then.
      const event: WorkflowEvent = {
        type: "board.stale",
        subject: found[0] ? { ticket: found[0].ticket } : {},
        actor: { ...WORKSTATE_ACTOR },
        data: { tickets: found, at: now.toISOString() },
      };

      await recordSynthetic(store, ctx, event, `board.stale:${now.toISOString()}`);
    },
  };
}
