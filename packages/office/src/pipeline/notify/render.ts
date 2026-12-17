import type { NoticePr } from "@outstaff/policy";
import type {
  NoticeEntry,
  NoticeGroup,
  NoticeItem,
  NoticeLinker,
  OpenThread,
} from "./notify.types.js";

/**
 * The agent's words, safe to post: all of them, and no mention that would notify anyone. Chat adapters keep a
 * `<@member>` mention as one, so the text the agent handed back gives up its brackets. The chat adapter splits a
 * message over its platform's limit; the agent is asked to keep it short.
 */
export function guardText(text: string): string {
  return text
    .trim()
    .split("\n")
    .map((l) => l.trimEnd())
    .join("\n")
    .replaceAll(/<([@!#][^>]*)>/g, "$1");
}

/** The pull requests of several notices, each once, in the order they came. */
function unionPrs(entries: readonly NoticeEntry[]): NoticePr[] {
  const seen = new Map<string, NoticePr>();
  for (const pr of entries.flatMap((e) => e.prs)) {
    seen.set(pr.ref, { ...seen.get(pr.ref), ...pr });
  }

  return [...seen.values()];
}

/**
 * A human's notices as the lines of one message: one per ticket (a pull request without a ticket is one of its own),
 * with every pull request named for it, the latest need and the latest text.
 */
/** The group a notice joins in a message: its ticket, else its first pull request, else its own event. */
export const groupKey = (e: NoticeEntry) => e.ticket ?? `pr:${e.prs[0]?.ref ?? e.event}`;

export function groupNotices(entries: readonly NoticeEntry[]): NoticeGroup[] {
  const groups = new Map<string, NoticeEntry[]>();
  for (const e of entries) {
    const key = groupKey(e);
    groups.set(key, [...(groups.get(key) ?? []), e]);
  }

  return [...groups.values()].map((group) => {
    const latest = group.at(-1)!;
    const text = group.findLast((e) => e.text)?.text;
    const peer = group.findLast((e) => e.peer)?.peer;
    const question = group.findLast((e) => e.question)?.question;
    return {
      need: latest.need,
      ...(latest.ticket ? { ticket: latest.ticket } : {}),
      prs: unionPrs(group),
      ...(text ? { text } : {}),
      ...(question ? { question } : {}),
      ...(peer ? { peer } : {}),
    };
  });
}

const link = (label: string, url: string | undefined) => (url ? `[${label}](${url})` : label);

/** A pull request, and the head whose checks passed when the notice waited for them. */
const prText = (p: NoticePr) =>
  `${link(p.ref, p.url)}${p.head ? ` (checks passed on ${p.head.slice(0, 7)})` : ""}`;

const NEED = {
  review: "Ready for your review",
  blocked: "Blocked, needs you",
  shipped: "Shipped, the summary is on",
  reminder: "Still blocked, needs you",
} as const;

/**
 * What is needed, and the links: the pull requests first, since the human acts on them, with the ticket they are for
 * after them; the ticket alone when there is none (a blocked ticket).
 */
function itemLine(item: NoticeItem): string {
  const ticket = item.ticket
    ? `${link(item.ticket.key, item.ticket.url)}${item.ticket.title ? ` ${item.ticket.title}` : ""}`
    : "";

  const prs = item.prs.map(prText).join(", ");
  const what = prs
    ? `pull request${item.prs.length > 1 ? "s" : ""} ${prs}${ticket ? `, for ${ticket}` : ""}`
    : ticket;

  return `${NEED[item.need]}: ${what}`;
}

/** The most of a thread's first comment a notice shows. */
const THREAD_CHARS = 120;

/** A thread still open, as a line: the first line of its first comment, linked. */
function threadLine(t: OpenThread): string {
  const first = guardText(t.body).split("\n")[0]!;
  const short = first.length > THREAD_CHARS ? `${first.slice(0, THREAD_CHARS - 1)}…` : first;
  return `- ${link(short || "(no text)", t.url)}`;
}

/** Names as a sentence lists them: `a`, `a and b`, `a, b and c`. */
const namesOf = (names: readonly string[]) =>
  [names.slice(0, -1).join(", "), names.at(-1)].filter(Boolean).join(" and ");

/**
 * How the peer review the notice waited for ended: approved, with a link to the review and the suggestions still
 * open; or stopped at the cap of review rounds, with the must-fix threads still open.
 */
function peerLines(item: NoticeItem): string[] {
  const peer = item.peer;
  if (!peer) {
    return [];
  }

  const threads = (item.threads ?? []).map(threadLine);
  if (peer.outcome === "approved") {
    const review = peer.url ? ` ([review](${peer.url}))` : "";
    return [
      `Approved by ${namesOf(peer.by)}, its peer reviewer${peer.by.length > 1 ? "s" : ""}${review}.`,
      ...(threads.length > 0 ? ["Suggestions still open:", ...threads] : []),
    ];
  }

  return [
    `Peer review by ${peer.by} reached its cap of ${peer.rounds} rounds without an approval: you decide what is still in dispute.`,
    ...(threads.length > 0 ? ["Must-fix threads still open:", ...threads] : []),
  ];
}

/**
 * An item's lines: the agent's words first, when it gave any, with what they name bare linked, then how a peer review
 * it waited for ended, then what is needed with the links.
 */
function itemLines(item: NoticeItem, link: NoticeLinker): string[] {
  const said = item.text ? link(guardText(item.text), item) : "";
  return [...(said ? said.split("\n") : []), ...peerLines(item), itemLine(item)];
}

/** An item as an entry of a list: its first line bulleted, the others indented under it. */
const listed = (lines: string[]) => lines.map((l, i) => (i === 0 ? `- ${l}` : l ? `  ${l}` : l));

const unlinked: NoticeLinker = (text) => text;

/**
 * The direct message: one item as the agent's words and a line with its links; several as a list. `link` links the
 * references the agent's words name bare.
 */
export function renderNotice(items: readonly NoticeItem[], link = unlinked): string {
  if (items.length === 1) {
    return itemLines(items[0]!, link).join("\n");
  }

  return ["Waiting for you:", ...items.flatMap((item) => listed(itemLines(item, link)))].join("\n");
}
