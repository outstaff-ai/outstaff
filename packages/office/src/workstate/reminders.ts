import type { TeamConfig, WorkflowEvent } from "@outstaff/core";
import type { RefreshCtx, WorkstateCore } from "./core.types.js";
import { recordSynthetic, WORKSTATE_ACTOR } from "./synthetic.js";
import type { TicketRecord } from "./types.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const BOOK = "question_waiting";

/** A question waiting on a human: who, since when the office saw it with them, and when they were last reminded. */
interface Waiting {
  human: string;
  since: string;
  reminded?: string;
}

type Book = Record<string, Waiting>;

/** `policies.unblock.remind_after`: working days, or undefined when it is off. */
export function remindAfter(team: Pick<TeamConfig, "policies">): number | undefined {
  const after = team.policies?.unblock?.remind_after ?? 2;
  return after === "off" ? undefined : after;
}

/** Saturday and Sunday, in UTC. */
const weekend = (t: number) => {
  const day = new Date(t).getUTCDay();
  return day === 0 || day === 6;
};

/**
 * The time `days` working days after `from`: one day on for each, skipping Saturdays and Sundays (UTC). The office has
 * no calendar of holidays or time zones; Monday to Friday in UTC is the simple, documented choice.
 */
export function addWorkingDays(from: number, days: number): number {
  let t = from;
  let left = days;
  while (left > 0) {
    t += DAY_MS;
    if (!weekend(t)) {
      left -= 1;
    }
  }

  return t;
}

/** The ticket's entry now: the one it had for the same human, else a new one from now. */
function entryOf(book: Book, key: string, human: string, now: string): Waiting {
  const had = book[key];
  return had?.human === human ? had : { human, since: now };
}

/** The human a ticket waits on: blocked, and assigned to a human. */
const waitsOn = (t: TicketRecord) =>
  !t.goneAt && t.status === "blocked" && t.assignee?.kind === "human" ? t.assignee.id : undefined;

/**
 * Raises `ticket.question_waiting` for a ticket blocked with a human once `policies.unblock.remind_after` working days
 * passed since the office first saw it with them, or since their last reminder: once per period, never on the poll it
 * first sees the ticket with them. A ticket given to another human starts over; one no longer with a human is
 * forgotten. Remembered in the store, so across restarts.
 */
export function createReminders(core: WorkstateCore) {
  const { store, clock, logger, team } = core;

  const read = async () => ((await store.getSubject(BOOK, "all"))?.data as Book | undefined) ?? {};

  const remind = async (ctx: RefreshCtx, key: string, w: Waiting, now: string) => {
    const event: WorkflowEvent = {
      type: "ticket.question_waiting",
      subject: { ticket: key },
      actor: { ...WORKSTATE_ACTOR },
      data: { human: w.human, since: w.since, at: now },
    };

    await recordSynthetic(store, ctx, event, `ticket.question_waiting:${key}:${now}`);
    logger.info(
      `workstate: ticket.question_waiting on ${key}: waits on ${w.human} since ${w.since}`,
    );
  };

  return {
    async remindIfDue(ctx: RefreshCtx) {
      const days = remindAfter(team);
      if (days === undefined) {
        return;
      }

      const now = clock.now().toISOString();
      const book = await read();
      const next: Book = {};
      for (const t of core.tickets.values()) {
        const human = waitsOn(t);
        if (!human) {
          continue;
        }

        const w = entryOf(book, t.key, human, now);
        const due = addWorkingDays(Date.parse(w.reminded ?? w.since), days) <= Date.parse(now);
        if (due) {
          await remind(ctx, t.key, w, now);
        }

        next[t.key] = due ? { ...w, reminded: now } : w;
      }

      if (JSON.stringify(next) !== JSON.stringify(book)) {
        await store.upsertSubject(BOOK, "all", next);
      }
    },
  };
}
