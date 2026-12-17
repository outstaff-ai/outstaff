import { humanOf } from "#/office-requester.js";
import { recentSent } from "./book.js";
import { keysOf } from "./held.js";
import type {
  NoticeBook,
  NoticeDeskOptions,
  NoticeEntry,
  NoticeGroup,
  NoticeThread,
  NoticeTold,
  PendingNotices,
} from "./notify.types.js";
import { createNoticeLinker } from "./links.js";
import { groupKey, groupNotices, renderNotice } from "./render.js";
import { escalationText, questionText } from "./text.js";
import { peerThreads } from "./threads.js";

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

export const NOTHING: NoticeTold = { keys: [], groups: new Set() };

/** Whether the notice is one of the group's: the same ticket, else the same first pull request. */
const sameGroup = (g: NoticeGroup, e: NoticeEntry) =>
  e.ticket ? g.ticket === e.ticket : !g.ticket && g.prs[0]?.ref === e.prs[0]?.ref;

/** Sends a due human's notices: one message per destination, of the groups the human was not told yet. */
export function createNoticeSender(opts: NoticeDeskOptions) {
  const { team, workState, logger: log } = opts;
  const link = createNoticeLinker(opts);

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
   * The message for the groups not told yet, or undefined when the human was told all of it, which is logged. A
   * hand-back (a notice with the agent's words), an agent's question, the end of a peer review and a head whose checks
   * passed are always news; a pull request or an assignment told in the last hour is not. `told` names the groups the
   * message carries, by `groupKey`.
   */
  async function message(p: PendingNotices, sent: ReadonlySet<string>) {
    const news = (g: NoticeGroup) =>
      !!(g.text || g.peer || g.question) ||
      g.prs.some((pr) => pr.head) ||
      keysOf(p.human, g).some((k) => !sent.has(k));

    const all = groupNotices(p.entries);
    for (const g of all.filter((x) => !news(x))) {
      log.info(
        `notify: nothing sent to ${p.human} about ${g.ticket ?? g.prs[0]?.ref}: told of it within the hour`,
        { as: p.as },
      );
    }

    const groups = all.filter(news);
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

    const told = new Set(
      p.entries.filter((e) => groups.some((g) => sameGroup(g, e))).map(groupKey),
    );

    return {
      body: renderNotice(items, link),
      keys: groups.flatMap((g) => keysOf(p.human, g)),
      told,
    };
  }

  /** One message: in the human's direct messages (`to`), or as a reply in a chat thread with them. */
  async function post(
    p: PendingNotices,
    where: { to: string } | NoticeThread,
    sent: ReadonlySet<string>,
  ): Promise<NoticeTold> {
    const m = await message(p, sent);
    if (!m) {
      return NOTHING;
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

    return { keys: m.keys, groups: m.told };
  }

  /**
   * Sends one human's notices, or logs why it cannot; what the human was told, to remember. Notices about tickets tied
   * to a chat thread with them go as a reply in that thread, the rest as one direct message.
   */
  async function send(p: PendingNotices, b: NoticeBook, at: Date): Promise<NoticeTold> {
    const chat = humanOf(team, p.human)?.identities.chat;
    if (!chat) {
      log.info(`notify: ${p.human} has no chat identity (humans[].identities.chat): nothing sent`, {
        as: p.as,
        tickets: p.entries.map((e) => e.ticket).filter((t) => t !== undefined),
      });

      return NOTHING;
    }

    const sent = new Set(recentSent(b, at.getTime()).map((s) => s.key));
    const told = { keys: [] as string[], groups: new Set<string>() };
    for (const [where, entries] of destinations(p.entries, chat)) {
      const out = await post({ ...p, entries }, where, sent);
      told.keys.push(...out.keys);
      out.groups.forEach((g) => told.groups.add(g));
    }

    return told;
  }

  return send;
}
