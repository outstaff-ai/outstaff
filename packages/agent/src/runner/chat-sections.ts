import type { ChatMessage } from "@outstaff/core";
import type { ChatSections } from "./chat.types.js";

/** How many messages of a thread are read to find the one that started it; a chat pages through a thread anyway. */
export const THREAD_READ_LIMIT = 1000;

/** A message at the top level of its conversation: a thread's first message carries its own id as its thread. */
const topLevel = (m: ChatMessage) => m.thread === undefined || m.thread === m.id;

const byTime = (a: ChatMessage, b: ChatMessage) => a.at.localeCompare(b.at);

const latestBy = (messages: ChatMessage[], requester: string) =>
  messages.findLast((m) => m.author.id === requester && !m.author.bot);

/** The thread's first message and its latest others, up to `limit` in all, and how many were left out. */
function cut(messages: ChatMessage[], root: string, limit: number) {
  const first = messages.filter((m) => m.id === root);
  const rest = messages.filter((m) => m.id !== root);
  const kept = rest.slice(Math.max(0, rest.length - (limit - first.length)));
  return { thread: [...first, ...kept], omitted: rest.length - kept.length };
}

/** Where a chat item came from, to sort its conversation. */
interface Where {
  thread: string;
  requester: string;
  limit: number;

  /**
   * A chat session in a direct message, where later top-level messages join the first one's session: the latest of
   * them is the one answered.
   */
  joins: boolean;
}

/**
 * The message answered: the requester's latest reply in the thread, else the message that started it, or in a direct
 * message's chat session their latest top-level message since.
 */
function answeredIn(inThread: ChatMessage[], top: ChatMessage[], where: Where) {
  const root = inThread.find((m) => m.id === where.thread);
  const since = where.joins
    ? top.filter((m) => topLevel(m) && (!root || m.at >= root.at)).toSorted(byTime)
    : [];

  return (
    latestBy(
      inThread.filter((m) => m.id !== where.thread),
      where.requester,
    ) ??
    latestBy(since, where.requester) ??
    root
  );
}

/**
 * Sorts a chat item's conversation into its sections. `inThread` is the thread the item came from, oldest first; `top`
 * the latest top-level messages of the conversation. Only a message in a thread with other messages has a thread
 * section.
 */
export function chatSections(
  inThread: ChatMessage[],
  top: ChatMessage[],
  where: Where,
): ChatSections {
  const answered = answeredIn(inThread, top, where);
  const reply = inThread.length > 1 && inThread.some((m) => m.id === answered?.id);
  const started = reply && answered?.id === where.thread;
  const { thread, omitted } = reply
    ? cut(
        inThread.filter((m) => m.id !== answered?.id),
        where.thread,
        where.limit,
      )
    : { thread: [], omitted: 0 };

  // A top-level message's own thread is part of the conversation, like any other top-level message.
  const seen = new Set(
    [...(reply ? inThread : []), ...(answered ? [answered] : [])].map((m) => m.id),
  );

  const outside = top
    .filter((m) => topLevel(m) && !seen.has(m.id) && (!answered || m.at < answered.at))
    .toSorted(byTime);

  return { ...(answered ? { answered } : {}), thread, started, omitted, outside };
}
