import type { TeamConfig } from "@outstaff/core";
import type { LinkHumanWait, LinkResultOf } from "@outstaff/protocol";
import type { HumanWait } from "#/workstate/index.js";
import type { OfficeLinkOptions, SubjectLinks } from "./link.types.js";
import { subjectUrls } from "./urls.js";

type Humans = TeamConfig["humans"];

/** A human's name from `humans`, by tracker or code host identity; null when no entry matches. */
function nameOf(humans: Humans, id: string): string | null {
  const lower = id.toLowerCase();
  const found = (humans ?? []).find((h) =>
    [h.identities.tracker, h.identities.vcs].some((x) => x?.toLowerCase() === lower),
  );

  return found?.name ?? null;
}

const withUrl = (url: string | undefined) => (url ? { url } : {});

/** One wait as the link gives it, with the links its adapters know, else the ones its records keep. */
export function presentWait(w: HumanWait, links: SubjectLinks, humans: Humans): LinkHumanWait {
  const ticket = w.ticket;
  return {
    waitsFor: w.waitsFor,
    ticket: ticket
      ? {
          key: ticket.key,
          title: ticket.title,
          status: ticket.status ?? null,
          ...withUrl(subjectUrls(links, { ticket: ticket.key }).ticket ?? ticket.url),
        }
      : null,
    prs: w.prs.map((p) => ({
      ref: p.subject,
      title: p.title,
      ...withUrl(subjectUrls(links, { pr: p.ref }).pr ?? p.url),
      approved: p.approved,
    })),
    agent: w.agent ?? null,
    humans: w.humans.map((id) => ({ id, name: nameOf(humans, id) })),
    since: w.since,
    ...(w.question ? { question: w.question } : {}),
  };
}

/** What waits on a human now, oldest first; nothing when the office has no work state to read it from. */
export function waitingOnHumans(opts: OfficeLinkOptions): LinkResultOf<"waiting_on_humans"> {
  const waits = opts.waiting?.() ?? [];
  return {
    at: opts.clock.now().toISOString(),
    waits: waits.map((w) => presentWait(w, opts.links, opts.team.humans)),
  };
}
