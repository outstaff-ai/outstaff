import { humanOf } from "#/office-requester.js";
import type { Notify } from "#/pipeline/decisions.types.js";
import { createNoticeBook, recentSent } from "./book.js";
import { holdNotice, keysOf } from "./held.js";
import type {
  NoticeBook,
  NoticeDesk,
  NoticeDeskOptions,
  NoticeEntry,
  NoticeGroup,
  NoticeThread,
  PendingNotices,
} from "./notify.types.js";
import { groupNotices, renderNotice } from "./render.js";
import { createNoticeLinker } from "./links.js";
import { askedInChat, tiedThread } from "./asked.js";
import { createChecksGate } from "./checks.js";
import { createSupersede } from "./superseded.js";
import { writeNotified } from "./seen.js";
import { escalationText, questionText } from "./text.js";
import { peerThreads } from "./threads.js";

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

/** A human's held notices by where they go: the direct message to `chat`, or a chat thread, in the order they came. */
function destinations(entries: readonly NoticeEntry[], chat: string) {
  const out = new Map<string, [{ to: string } | NoticeThread, NoticeEntry[]]>();
  for (const e of entries) {
    const key = e.thread ? `${e.thread.channel}:${e.thread.thread}` : "";
    const [where, held] = out.get(key) ?? [e.thread ?? { to: chat }, []];
    out.set(key, [where, [...held, e]]);
  }

  return [...out.values()];
}

/**
 * The notices of the pipeline, sent by the agent each is from as one direct message per human. A notice waits for
 * the debounce window to pass with no new one for the same human and agent, and while the agent's round on its ticket
 * still runs (a pull request opened in a round goes with that round's hand-back), at most `MAX_HOLD_MS`. A review
 * notice then waits for the checks on its pull requests' heads (`createChecksGate`), and a notice that more work of
 * the agent on its ticket or pull request, queued or running, makes stale is dropped (`createSupersede`). What the
 * human was told within the last hour is not told again.
 */
export function createNoticeDesk(opts: NoticeDeskOptions): NoticeDesk {
  const { team, workState, clock, logger: log } = opts;
  const book = createNoticeBook(opts.store);
  const gate = createChecksGate(opts);
  const supersede = createSupersede(opts);
  const debounceMs = debounceSeconds(team) * 1000;
  const link = createNoticeLinker(opts);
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

  /**
   * A group's words: with an agent's question, the question (linked) and the sender's line, or only its link for a
   * reminder; else the agent's own words, or, for a blocked ticket it gave to a human, its latest comment on it.
   */
  async function textOf(p: PendingNotices, g: NoticeGroup) {
    if (g.question || g.need === "reminder") {
      return questionText(opts, g);
    }

    return (
      g.text ??
      (g.ticket && g.need === "blocked" ? escalationText(opts, p.as, g.ticket) : undefined)
    );
  }

  /**
   * The message for the groups not told yet, or undefined when the human was told all of it. A hand-back (a notice
   * with the agent's words), an agent's question and the end of a peer review are always news; a pull request or an assignment told in the
   * last hour is not.
   */
  async function message(p: PendingNotices, sent: ReadonlySet<string>) {
    const groups = groupNotices(p.entries).filter(
      (g) => g.text || g.peer || g.question || keysOf(p.human, g).some((k) => !sent.has(k)),
    );

    if (groups.length === 0) {
      return undefined;
    }

    const items = await Promise.all(
      groups.map(async (g) => ({
        ...g,
        threads: await peerThreads(opts, g),
        text: await textOf(p, g),
        ticket: g.ticket
          ? {
              key: g.ticket,
              url: opts.tracker?.links.issue(g.ticket),
              title: workState.ticket(g.ticket)?.title,
            }
          : undefined,
      })),
    );

    return { body: renderNotice(items, link), keys: groups.flatMap((g) => keysOf(p.human, g)) };
  }

  /** One message: in the human's direct messages (`to`), or as a reply in a chat thread with them. */
  async function post(
    p: PendingNotices,
    where: { to: string } | NoticeThread,
    sent: ReadonlySet<string>,
  ): Promise<string[]> {
    const m = await message(p, sent);
    if (!m) {
      return [];
    }

    const first = p.entries[0]!.event;
    const thread = "to" in where ? "" : `:${where.channel}:${where.thread}`;
    await opts.acts.send(p.as, {
      id: `notify:${first}:${p.as}:${p.human}${thread}`,
      ops: [
        "to" in where
          ? { op: "chat_dm", to: where.to, body: m.body }
          : { op: "chat_reply", channel: where.channel, thread: where.thread, body: m.body },
      ],
      event: first,
    });

    log.info(
      `notify: ${p.as} tells ${p.human} in chat${thread ? ` (thread ${thread.slice(1)})` : ""}`,
      {
        events: p.entries.map((e) => e.event),
      },
    );

    return m.keys;
  }

  /**
   * Sends one human's notices, or logs why it cannot; what the human was told, to remember. Notices about tickets tied
   * to a chat thread with them go as a reply in that thread, the rest as one direct message.
   */
  async function send(p: PendingNotices, b: NoticeBook, at: Date): Promise<string[]> {
    const chat = humanOf(team, p.human)?.identities.chat;
    if (!chat) {
      log.info(`notify: ${p.human} has no chat identity (humans[].identities.chat): nothing sent`, {
        as: p.as,
        tickets: p.entries.map((e) => e.ticket).filter((t) => t !== undefined),
      });

      return [];
    }

    const sent = new Set(recentSent(b, at.getTime()).map((s) => s.key));
    const told: string[] = [];
    for (const [where, entries] of destinations(p.entries, chat)) {
      told.push(...(await post({ ...p, entries }, where, sent)));
    }

    return told;
  }

  /** Sends what of a due human's notices may go; what it keeps for later, and what the human was told. */
  async function sendDue(p: PendingNotices, b: NoticeBook, at: Date) {
    const split = await gate.split(p);
    const held = split.hold.length > 0 ? [{ ...p, entries: split.hold }] : [];
    // Judged each time a notice is due, so work queued while it waited for its checks supersedes it too.
    const go = await supersede(p, split.go);
    if (go.length === 0) {
      return { keep: held, told: [] };
    }

    try {
      const told = await send({ ...p, entries: go }, b, at);
      await gate.sent(p.human, go);
      return { keep: held, told };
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
      await book.change(async (b) => ({
        book: holdNotice(b, notice, eventId, now().toISOString(), thread),
        out: undefined,
      }));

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
