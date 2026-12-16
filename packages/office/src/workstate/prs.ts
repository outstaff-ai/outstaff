import type { PrRef, PullRequest, RepoRef, WorkflowEvent } from "@outstaff/core";
import type {
  PrLive,
  PrOps,
  RefreshCtx,
  RefreshPrOptions,
  TicketOps,
  UnblockOps,
  WorkstateCore,
} from "./core.types.js";
import { openPrs, prGone, teamRepo } from "./derive.js";
import { ticketCandidates } from "./infer.js";
import { inferStackRefs, inferTicketRefs } from "./item-refs.js";
import { personNode, prNode, relink, ROOT, ticketNode } from "./links.js";
import { startMergeChecks } from "./merge-checks.js";
import { ciFailure, keptLive, readLive, toPrRecord } from "./pr-record.js";
import { baseOf, moved, reached } from "./pr-changes.js";
import { recordSynthetic, WORKSTATE_ACTOR } from "./synthetic.js";
import type { PrRecord } from "./types.js";

/** What a push says of the pull request before it: its head, and the paths it changed when they were read. */
const pushData = (prev: PrRecord) => ({
  before: prev.headSha,
  ...(prev.files ? { filesBefore: prev.files } : {}),
});

/** Pull request records: read from the code host, linked to tickets and stacks, and the events they raise. */
export function createPrs(
  core: WorkstateCore,
  ticketOps: TicketOps,
  { stackDependents }: Pick<UnblockOps, "stackDependents">,
): PrOps {
  const { store, vcs, tracker, clock, logger, prs, vcsPeople, prSubject, ticketLinks } = core;
  const { ensureTicket } = ticketOps;
  // An agent's pull request's changed paths are read only while the team names reviewers by path.
  const byPath = Object.keys(core.team.policies?.review.paths ?? {}).length > 0;
  const wantsFiles = (person: string | undefined) => byPath && person !== undefined;
  const synthetic = async (
    ctx: RefreshCtx,
    type:
      | "pr.conflicted"
      | "pr.ci_failed"
      | "pr.ci_passed"
      | "pr.base_merged"
      | "pr.linked"
      | "pr.ready_for_review"
      | "pr.synchronize",
    rec: PrRecord,
    data: Record<string, unknown>,
    once = rec.headSha,
  ) => {
    const event: WorkflowEvent = {
      type,
      subject: { pr: rec.ref, ...(rec.ticket ? { ticket: rec.ticket } : {}) },
      actor: { ...WORKSTATE_ACTOR },
      data: { ...data, sha: rec.headSha, at: clock.now().toISOString() },
    };

    await recordSynthetic(store, ctx, event, `${type}:${prSubject(rec.ref)}:${once}`);
  };

  /** The ticket a pull request links to: the first candidate by `ticketCandidates` (branch, title, closing keyword) that the tracker knows. */
  const ticketOfDraft = async (
    draft: { headRef: string; title: string; body?: string },
    prev?: PrRecord,
    repo?: RepoRef,
  ): Promise<string | undefined> => {
    // A draft names no repository, so every repository's patterns apply to it.
    const candidates = ticketCandidates(draft, ticketLinks(repo));
    const kept = candidates.find((c) => c.key === prev?.ticket);
    if (kept) {
      return kept.key;
    }

    for (const { key, source } of candidates) {
      if (!tracker || (await ensureTicket(key))) {
        logger.info("pull request linked to ticket", {
          headRef: draft.headRef,
          ticket: key,
          source,
        });

        return key;
      }
    }

    return undefined;
  };

  const inferTicket = (pr: PullRequest, prev?: PrRecord) =>
    ticketOfDraft({ headRef: pr.head.ref, title: pr.title, body: pr.body }, prev, pr.repo);

  const restack = async (repo: RepoRef) => {
    const open = openPrs(core, repo);
    for (const rec of open) {
      const base = open.find((o) => o !== rec && o.headRef === rec.baseRef);
      const next = base && prSubject(base.ref);
      if (next === rec.stackedOn) {
        continue;
      }

      const key = prSubject(rec.ref);
      const updated: PrRecord = { ...rec };
      if (next) {
        updated.stackedOn = next;
      } else {
        delete updated.stackedOn;
      }

      prs.set(key, updated);
      await store.upsertSubject("pr", key, updated);
      await relink(
        store,
        prNode(key),
        "stacked_on",
        rec.stackedOn ? prNode(rec.stackedOn) : undefined,
        next ? prNode(next) : undefined,
      );

      if (next) {
        await inferStackRefs(store, key, next);
      }
    }
  };

  /**
   * The code host lost the pull request or stopped letting the office read it: say so once, take it out of the open
   * set and its stack, and keep the record for when an event names it or the host lists it again. One the state never held only gets the warning.
   */
  const markGone = async (ref: PrRef, known: PrRecord | undefined) => {
    const key = prSubject(ref);
    if (!known) {
      logger.warn("pull request not found", { pr: key });
      return;
    }

    if (known.goneAt) {
      return;
    }

    logger.warn("pull request gone, no longer refreshing it", { pr: key });
    const at = clock.now().toISOString();
    const { stackedOn, ...rest } = known;
    const rec: PrRecord = { ...rest, goneAt: at, updatedAt: at };
    prs.set(key, rec);
    await store.upsertSubject("pr", key, rec);
    await relink(store, prNode(key), "stacked_on", stackedOn ? prNode(stackedOn) : undefined);
    await restack(ref.repo);
  };

  /**
   * The pull request as the code host has it; undefined outside the team's repositories or when the host lost it.
   * A gone one is out of the open set, so only an event or the host listing it again reads it.
   */
  const fetchPr = async (
    ref: PrRef,
    known: PrRecord | undefined,
    o: RefreshPrOptions,
  ): Promise<PullRequest | undefined> => {
    if (!teamRepo(core, ref.repo)) {
      return undefined;
    }

    try {
      return await vcs.getPullRequest(ref.repo, ref.number, { waitForMergeable: o.wait ?? false });
    } catch (error) {
      if (prGone(error)) {
        await markGone(ref, known);
        return undefined;
      }

      throw error;
    }
  };

  /**
   * A draft marked ready, and a push (a new head commit), each once per head commit: not every code host reports them
   * as events the office reads. A link to a ticket, once per ticket: one linked on first sight is linked by its
   * `pr.opened`.
   */
  const raiseChanges = async (ctx: RefreshCtx, rec: PrRecord, prev: PrRecord | undefined) => {
    if (prev?.draft && !rec.draft) {
      await synthetic(ctx, "pr.ready_for_review", rec, {});
    }

    if (moved(rec, prev)) {
      await synthetic(ctx, "pr.synchronize", rec, pushData(prev!));
    }

    if (prev && rec.ticket && rec.ticket !== prev.ticket) {
      await synthetic(ctx, "pr.linked", rec, { ticket: rec.ticket }, rec.ticket);
    }
  };

  /**
   * The events a change of an open pull request raises, each once per head commit: it conflicts (again on a new head
   * or base commit), or the CI of its head failed or passed; and the changes `raiseChanges` raises.
   */
  const raiseEvents = async (
    ctx: RefreshCtx,
    rec: PrRecord,
    prev: PrRecord | undefined,
    links: PrLive["links"],
  ) => {
    if (reached(rec, prev, "mergeable", "conflicting", true)) {
      await synthetic(
        ctx,
        "pr.conflicted",
        rec,
        baseOf(rec),
        `${rec.headSha}:${rec.baseSha ?? ""}`,
      );
    }

    if (reached(rec, prev, "ci", "failure")) {
      await synthetic(ctx, "pr.ci_failed", rec, ciFailure(rec.checks, links));
    }

    if (reached(rec, prev, "ci", "success")) {
      await synthetic(ctx, "pr.ci_passed", rec, { passing: rec.checks.map((c) => c.name) });
    }

    await raiseChanges(ctx, rec, prev);
  };

  const save = async (key: string, rec: PrRecord, prev: PrRecord | undefined) => {
    prs.set(key, rec);
    await store.upsertSubject("pr", key, rec);
    await store.link(ROOT, prNode(key), "tracks");
    await relink(
      store,
      prNode(key),
      "implements",
      prev?.ticket ? ticketNode(prev.ticket) : undefined,
      rec.ticket ? ticketNode(rec.ticket) : undefined,
    );

    await inferTicketRefs(store, key, rec, prev);

    await relink(
      store,
      prNode(key),
      "authored_by",
      prev?.author.person ? personNode(prev.author.person) : undefined,
      rec.author.person ? personNode(rec.author.person) : undefined,
    );

    await restack(rec.ref.repo);
  };

  const refreshPr = async (
    ctx: RefreshCtx,
    ref: PrRef,
    o: RefreshPrOptions = {},
  ): Promise<void> => {
    const known = prs.get(prSubject(ref));
    const pr = await fetchPr(ref, known, o);
    if (!pr) {
      return;
    }

    const key = prSubject({ repo: pr.repo, number: pr.number });
    const prev = prs.get(key) ?? known;
    const open = pr.state === "open";
    const person = vcsPeople.get(pr.author.login.toLowerCase());
    const live = open ? await readLive(vcs, pr, prev, wantsFiles(person)) : keptLive(prev);
    const ticket = await inferTicket(pr, prev);
    const now = clock.now().toISOString();
    const { review, verdict, agentReview } = o;
    const facts = { ...live, person, ticket, review, verdict, agentReview };
    const rec = startMergeChecks(core, toPrRecord(pr, prev, facts, now), prev, pr, {
      now,
      merged: o.merged,
    });

    // A pull request seen for the first time during a rescan sets the baseline instead of raising events.
    if (open && (prev || !o.baseline)) {
      await raiseEvents(ctx, rec, prev, live.links);
    }

    await save(key, rec, prev);
    // What may stack on it is a state, not a change: one first seen in a rescan counts too.
    await stackDependents(ctx, rec, prev);
  };

  /** The pull request was stacked on the branch of one that just merged: its base is gone from under it. */
  const raiseBaseMerged = async (ctx: RefreshCtx, rec: PrRecord, merged: PrRecord) => {
    const cause = {
      pr: merged.ref,
      title: merged.title,
      ...(merged.url ? { url: merged.url } : {}),
    };

    await synthetic(ctx, "pr.base_merged", rec, { cause, base: rec.baseRef });
  };

  return { refreshPr, ticketOfDraft, raiseBaseMerged };
}
