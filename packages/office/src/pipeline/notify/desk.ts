import type { Notify } from "#/pipeline/decisions.types.js";
import { createNoticeBook, recentSent } from "./book.js";
import { holdNotice } from "./held.js";
import type {
  NoticeBook,
  NoticeDesk,
  NoticeDeskOptions,
  NoticeEntry,
  PendingNotices,
} from "./notify.types.js";
import { groupKey } from "./render.js";
import { askedInChat, tiedThread } from "./asked.js";
import { createChecksGate } from "./checks.js";
import { createSupersede } from "./superseded.js";
import { writeNotified } from "./seen.js";
import { createNoticeSender } from "./send.js";

/** How long a notice waits for more to join it, when the team sets nothing (`pipeline.notify.debounce_seconds`). */
export const DEFAULT_DEBOUNCE_SECONDS = 60;

/**
 * How long a notice waits for more: the team's setting, else a minute, or longer than one poll of the office's sources,
 * so a pull request the poll reads after the hand-back still joins its message.
 */
export const debounceSeconds = (team: NoticeDeskOptions["team"]) =>
  team.pipeline?.notify?.debounce_seconds ??
  Math.max(DEFAULT_DEBOUNCE_SECONDS, (team.office?.poll_interval_seconds ?? 0) + 15);

/** A round that runs on and on holds its notices no longer than this. */
export const MAX_HOLD_MS = 30 * 60 * 1000;

/** The held notices in the order they came, which the message keeps: the latest words of a ticket win. */
const inOrder = (p: PendingNotices, held: readonly NoticeEntry[]) => {
  const at = (e: NoticeEntry) =>
    p.entries.findIndex((o) => o.event === e.event && o.ticket === e.ticket);

  return held.toSorted((a, b) => at(a) - at(b));
};

/**
 * The notices of the pipeline, sent by the agent each is from as one direct message per human. A notice waits for
 * the debounce window to pass with no new one for the same human and agent, and while the agent's round on its ticket
 * still runs (a pull request opened in a round goes with that round's hand-back), at most `MAX_HOLD_MS`. A review
 * notice then waits for the checks on its pull requests' heads (`createChecksGate`), and for more work of the agent
 * on its ticket or pull request, queued or running; a blocked notice that work makes stale is dropped
 * (`createSupersede`). `createNoticeSender` sends what is due, and leaves out what the human was told within the hour.
 */
export function createNoticeDesk(opts: NoticeDeskOptions): NoticeDesk {
  const { team, workState, clock, logger: log } = opts;
  const book = createNoticeBook(opts.store);
  const gate = createChecksGate(opts);
  const supersede = createSupersede(opts);
  const debounceMs = debounceSeconds(team) * 1000;
  const send = createNoticeSender(opts);
  const timers = new Set<() => void>();
  const now = () => clock.now();

  const due = (p: PendingNotices, at: Date) => {
    const t = at.getTime();
    if (t - Date.parse(p.last) < debounceMs) {
      return false;
    }

    const held = p.entries.some(
      (e) => e.ticket && workState.inRound(e.ticket, p.as, at.toISOString()),
    );

    return !held || t - Date.parse(p.first) >= MAX_HOLD_MS;
  };

  /** Sends what of a due human's notices may go; what it keeps for later, and what the human was told. */
  async function sendDue(p: PendingNotices, b: NoticeBook, at: Date) {
    const split = await gate.split(p);
    // Judged each time a notice is due, so work queued while it waited for its checks holds it too.
    const after = await supersede(p, split.go);
    const waiting = inOrder(p, [...split.hold, ...after.hold]);
    const held = waiting.length > 0 ? [{ ...p, entries: waiting }] : [];
    const go = after.go;
    if (go.length === 0) {
      return { keep: held, told: [] };
    }

    try {
      const told = await send({ ...p, entries: go }, b, at);
      // Only what a message carried was put in front of the human: the next comparison sees the rest as new.
      await gate.sent(
        p.human,
        go.filter((e) => told.groups.has(groupKey(e))),
      );

      return { keep: held, told: told.keys };
    } catch (error) {
      // Kept for the next flush: the act desk takes the same id once.
      log.warn("notify: could not hand a notice to its agent", {
        as: p.as,
        error: String(error),
      });

      return { keep: [p], told: [] };
    }
  }

  async function flush() {
    try {
      await gate.refresh((await book.read()).pending.filter((p) => due(p, now())));
      await book.change(async (b) => {
        const at = now();
        const keep: PendingNotices[] = [];
        const told: string[] = [];
        for (const p of b.pending) {
          if (!due(p, at)) {
            keep.push(p);
            continue;
          }

          const out = await sendDue(p, b, at);
          keep.push(...out.keep);
          told.push(...out.told);
        }

        const stamp = at.toISOString();
        const sent = [...recentSent(b, at.getTime()), ...told.map((key) => ({ key, at: stamp }))];
        return { book: { pending: keep, sent }, out: undefined };
      });
    } catch (error) {
      log.warn("notify: could not send the held notices", { error: String(error) });
    }
  }

  const later = () => {
    const cancel = clock.setTimeout(() => {
      timers.delete(cancel);
      void flush();
    }, debounceMs + 50);

    timers.add(cancel);
  };

  /** Logs the held notices a notice told elsewhere (a reply in a chat thread) takes the place of. */
  const replaced = (b: NoticeBook, n: Notify) => {
    const held = b.pending
      .filter((p) => p.as === n.as && p.human === n.human)
      .flatMap((p) => p.entries.filter((e) => e.ticket === n.ticket));

    for (const e of held) {
      log.info(
        `notify: nothing sent to ${n.human} about ${n.ticket}: told elsewhere (in a chat thread, or they asked in chat)`,
        { as: n.as, event: e.event },
      );
    }
  };

  return {
    async add(given: Notify, eventId: string, at?: string) {
      const asked = await askedInChat(opts, given, at);
      if (asked) {
        log.info(`notify: ${given.human} asked ${given.as} for it in chat: nothing sent`, {
          ticket: given.ticket,
        });
      }

      const notice = asked ? { ...given, told: true } : given;
      // What a notice sent later puts in front of the human is recorded when it goes; this one went already.
      if (notice.told && notice.ticket && notice.seen) {
        await writeNotified(opts.store, notice.ticket, notice.seen);
      }

      const thread = await tiedThread(opts, notice);
      await book.change(async (b) => {
        if (notice.told) {
          replaced(b, notice);
        }

        return {
          book: holdNotice(b, notice, eventId, now().toISOString(), thread),
          out: undefined,
        };
      });

      if (!notice.told) {
        later();
      }
    },

    flush,

    stop() {
      for (const cancel of timers) {
        cancel();
      }

      timers.clear();
    },
  };
}
