import type { WorkGroup, WorkSection, WorkSummary } from "./types.js";
import { formatWorkGroupLine, groupWork } from "./work-groups.js";

/** The sections in the order they are listed, each with the item status it holds; only the queue is numbered. */
const SECTIONS = [
  { status: "active", heading: "Now", numbered: false },
  { status: "queued", heading: "Up next", numbered: true },
  { status: "waiting", heading: "Waiting", numbered: false },
  { status: "blocked", heading: "Blocked", numbered: false },
] as const;

const RANK: readonly string[] = SECTIONS.map((s) => s.status);

/** The status a group is listed under: that of its most current item, running ahead of queued, waiting, blocked. */
export function groupStatus(g: WorkGroup): string | undefined {
  const ranks = g.items.map((i) => RANK.indexOf(i.status)).filter((r) => r >= 0);
  return ranks.length ? RANK[Math.min(...ranks)] : undefined;
}

/**
 * The work list by what happens next: `Now` (what runs), `Up next` (the queue, numbered in the order the office runs
 * it), `Waiting` and `Blocked` (each with how long and why). The items come in the office's order, so each section
 * keeps it. A group with items in several states goes in the section of its most current item, and its line gives
 * the states of all its items. Empty sections are left out.
 */
export function workSections(
  items: readonly WorkSummary[],
  ticketUrl: (key: string) => string | undefined = () => undefined,
  now?: Date,
): WorkSection[] {
  const groups = groupWork(items);
  return SECTIONS.flatMap(({ status, heading, numbered }) => {
    const inSection = groups.filter((g) => groupStatus(g) === status);
    const lines = inSection.map((g, n) => {
      const line = formatWorkGroupLine(g, ticketUrl, now);
      return `${numbered ? `${n + 1}.` : "-"} ${line}`;
    });

    return inSection.length ? [{ heading, groups: inSection, lines }] : [];
  });
}

/** The sections as plain lines: each heading with a colon, then its lines. */
export const formatWorkSections = (sections: readonly WorkSection[]): string[] =>
  sections.flatMap((s) => [`${s.heading}:`, ...s.lines]);
