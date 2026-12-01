import type { PrRef, PullRequest, RepoRef, WorkflowEvent } from "@outstaff/core";
import type {
  PrLive,
  PrOps,
  RefreshCtx,
  RefreshPrOptions,
  TicketOps,
  WorkstateCore,
} from "./core.types.js";
import { openPrs, prGone, teamRepo } from "./derive.js";
import { ticketCandidates } from "./infer.js";
import { inferStackRefs, inferTicketRefs } from "./item-refs.js";
import { personNode, prNode, relink, ROOT, ticketNode } from "./links.js";
import { startMergeChecks } from "./merge-checks.js";
import { ciFailure, keptLive, readLive, toPrRecord } from "./pr-record.js";
import { recordSynthetic, WORKSTATE_ACTOR } from "./synthetic.js";
import type { PrRecord } from "./types.js";

/** Whether the head commit, or with `base` the base commit too, is not the one the previous record had. */
const moved = (rec: PrRecord, prev: PrRecord | undefined, base = false) =>
  prev !== undefined &&
  (prev.headSha !== rec.headSha || (base && (prev.baseSha ?? "") !== (rec.baseSha ?? "")));

/**
 * Whether the record reached the value on a commit the previous record did not have it on: it has it, and the
 * previous record did not, or had it on another head (with `base`, another base commit too). A new head whose checks
 * fail before a rescan saw them pending still counts.
 */
const reached = <K extends "mergeable" | "ci">(
  rec: PrRecord,
  prev: PrRecord | undefined,
  field: K,
  value: PrRecord[K],
  base = false,
) => rec[field] === value && (prev?.[field] !== value || moved(rec, prev, base));

/** The base a conflict is against: the branch, and its commit when the code host reports one. */
const baseOf = (rec: PrRecord) => ({
  base: rec.baseRef,
  ...(rec.baseSha ? { baseSha: rec.baseSha } : {}),
});

/** Pull request records: read from the code host, linked to tickets and stacks, and the events they raise. */
export function createPrs(core: WorkstateCore, ticketOps: TicketOps): PrOps {
  const { store, vcs, tracker, clock, logger, prs, vcsPeople, prSubject, ticketLinks } = core;
  const { ensureTicket } = ticketOps;
  const synthetic = async (
    ctx: RefreshCtx,
    type:
      | "pr.conflicted"
      | "pr.ci_failed"
      | "pr.ci_passed"
      | "pr.base_merged"
      | "pr.linked"
      | "pr.ready_for_review",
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
   * A draft marked ready, once per head commit: not every code host reports it (GitHub's events feed does not). A link
   * to a ticket, once per ticket: one linked on first sight is linked by its `pr.opened`.
   */
  const raiseChanges = async (ctx: RefreshCtx, rec: PrRecord, prev: PrRecord | undefined) => {
    if (prev?.draft && !rec.draft) {
      await synthetic(ctx, "pr.ready_for_review", rec, {});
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
    const live = open ? await readLive(vcs, pr) : keptLive(prev);
    const person = vcsPeople.get(pr.author.login.toLowerCase());
    const ticket = await inferTicket(pr, prev);
    const now = clock.now().toISOString();
    const rec = startMergeChecks(
      core,
      toPrRecord(pr, prev, { ...live, person, ticket, review: o.review, verdict: o.verdict }, now),
      prev,
      pr,
      { now, merged: o.merged },
    );

    // A pull request seen for the first time during a rescan sets the baseline instead of raising events.
    if (open && (prev || !o.baseline)) {
      await raiseEvents(ctx, rec, prev, live.links);
    }

    await save(key, rec, prev);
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
