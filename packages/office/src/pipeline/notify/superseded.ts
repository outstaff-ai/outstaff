import { CHAT_KIND } from "#/scheduler/policy.js";
import type { WorkItem } from "#/store/types.js";
import { worksOnTicket } from "#/workstate/blocked.js";
import type {
  ChecksSplit,
  NoticeDeskOptions,
  NoticeEntry,
  PendingNotices,
} from "./notify.types.js";

/** Work that is still to come: queued, or under way. */
const AHEAD = new Set<WorkItem["status"]>(["queued", "active"]);

/**
 * How long after the agent's later round on the subject ended a review notice still waits for it: the round ends
 * before its hand-back is judged, and the notice that hand-back makes (or the reply in a chat thread that tells the
 * human) joins this one only then.
 */
export const SETTLING_MS = 60_000;

/** Whether the item is a round that ended after the notice was made, so recently that its hand-back may still come. */
const settling = (e: NoticeEntry, now: number) => (i: WorkItem) =>
  !AHEAD.has(i.status) &&
  Date.parse(i.updatedAt) > Date.parse(e.at) &&
  now - Date.parse(i.updatedAt) < SETTLING_MS;

/** The subjects of the entry's work: its ticket and the ticket's pull requests, or the pull requests it names. */
function subjectsOf(workState: NoticeDeskOptions["workState"], e: NoticeEntry): Set<string> {
  const prs = e.ticket
    ? workState.prsOfTicket(e.ticket).map((r) => workState.prSubject(r.ref))
    : e.prs.map((p) => p.ref);

  return new Set([...(e.ticket ? [`ticket:${e.ticket}`] : []), ...prs.map((r) => `pr:${r}`)]);
}

/**
 * Whether the item is more work on the entry's ticket or pull requests. A blocked notice, or a reminder of one, is
 * superseded only by the reply to it: work a human started on the ticket since the block was told.
 */
const supersedes = (e: NoticeEntry, subjects: ReadonlySet<string>) => (i: WorkItem) =>
  !!i.subject &&
  subjects.has(`${i.subject.type}:${i.subject.ref}`) &&
  (e.need === "review" || (i.trigger === "human" && Date.parse(i.updatedAt) >= Date.parse(e.at)));

const what = (e: NoticeEntry) => e.ticket ?? e.prs[0]?.ref;
const workOf = (i: WorkItem) => `${i.id} (${i.kind} on ${i.subject!.ref})`;

/**
 * Splits the notices by the agent's work still to come on the same ticket or pull request, queued or running. A review
 * notice waits for that work, and for `SETTLING_MS` after it ended: its round may hand back as done, whose notice then goes with this one as one message,
 * or silently (a round answering a review often does), when this one is still the news. A blocked notice, or a
 * reminder of one, that work makes stale is dropped: it tells the human nothing, so it is not recorded as what they
 * were told. The end of a peer review never waits: the author's next round does not say it.
 */
export function createSupersede(
  opts: Pick<NoticeDeskOptions, "store" | "workState" | "logger" | "clock">,
) {
  const { store, workState, logger: log, clock } = opts;
  const said = new Set<string>();

  /** Says once per notice that it waits for the agent's work. */
  const waits = (p: PendingNotices, e: NoticeEntry, by: WorkItem) => {
    const key = `${e.event}|${by.id}`;
    if (!said.has(key)) {
      said.add(key);
      log.info(
        `notify: ${p.as} holds the notice to ${p.human} about ${what(e)}: work ${workOf(by)} comes first`,
      );
    }
  };

  const drops = (p: PendingNotices, e: NoticeEntry, by: WorkItem) =>
    log.info(`notify: nothing sent to ${p.human} about ${what(e)}: superseded by ${workOf(by)}`, {
      as: p.as,
      event: e.event,
      item: by.id,
    });

  return async (p: PendingNotices, entries: readonly NoticeEntry[]): Promise<ChecksSplit> => {
    const out: ChecksSplit = { go: [], hold: [] };
    if (entries.length === 0) {
      return out;
    }

    const mine = (await store.listItems({ person: p.as })).filter(
      (i) => i.kind !== CHAT_KIND && worksOnTicket(i.kind),
    );

    const ahead = mine.filter((i) => AHEAD.has(i.status));
    const now = clock.now().getTime();
    // A review notice also waits for a later round that just ended, until its hand-back was judged.
    const later = (e: NoticeEntry) =>
      e.need === "review" ? [...ahead, ...mine.filter(settling(e, now))] : ahead;

    for (const e of entries) {
      const by = e.peer ? undefined : later(e).find(supersedes(e, subjectsOf(workState, e)));
      if (!by) {
        out.go.push(e);
      } else if (e.need === "review") {
        waits(p, e, by);
        out.hold.push(e);
      } else {
        drops(p, e, by);
      }
    }

    return out;
  };
}
