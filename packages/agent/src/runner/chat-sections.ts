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

/**
 * Sorts a chat item's conversation into its sections. `inThread` is the thread the item came from, oldest first; `top`
 * the latest top-level messages of the conversation. The answered message is the requester's latest reply in the
 * thread, else (a top-level message) their latest top-level one. Only a message in a thread with other messages has a
 * thread section.
 */
export function chatSections(
  inThread: ChatMessage[],
  top: ChatMessage[],
  where: { thread: string; requester: string; limit: number },
): ChatSections {
  const replies = inThread.filter((m) => m.id !== where.thread);
  const answered =
    latestBy(replies, where.requester) ??
    latestBy(top.filter(topLevel).toSorted(byTime), where.requester) ??
    inThread.find((m) => m.id === where.thread);

  // A thread is shown when the answered message is in it with others; it is left out of it unless it started it.
  const reply = inThread.length > 1 && inThread.some((m) => m.id === answered?.id);
  const { thread, omitted } = reply
    ? cut(
        inThread.filter((m) => m.id !== answered?.id || m.id === where.thread),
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

  return { ...(answered ? { answered } : {}), thread, omitted, outside };
}
