import { policyOn, silentLogger } from "@outstaff/core";
import { Unanswered, type Offer } from "#/office-client/index.js";
import { acknowledgeFeedback } from "./reactions.js";
import { createSessionManager } from "./sessions.js";
import type { WorkLoopOptions, WorkLoop } from "./loop.types.js";
import { until } from "./offers-until.js";
import { reason } from "./reason.js";
import { CHAT_KIND, createWorker } from "./work.js";

export function createWorkLoop(opts: WorkLoopOptions): WorkLoop {
  const log = opts.log ?? silentLogger;
  const sessions = opts.sessions ?? createSessionManager(opts.office, log);
  const work = createWorker({ opts, log, sessions });
  let stopping = false;
  let draining = false;
  let end!: () => void;
  const ended = new Promise<void>((resolve) => (end = resolve));
  const closed = () => stopping || draining;
  const running = new Map<string, AbortController>();
  const inFlight = new Set<Promise<void>>();
  let workLane: Promise<void> = Promise.resolve();

  /**
   * Takes the offer; an offer the office would not give us is dropped. An accept the office did not answer may still
   * have reached it, so the offer is given back: on the same connection the office handles it after the accept. After
   * a reconnect the office has already requeued it, and offers it again.
   */
  async function accepted(id: string): Promise<boolean> {
    try {
      await opts.office.accept(id, {
        runtime: opts.runtimeName,
        level: opts.level,
        model: opts.model,
      });

      return true;
    } catch (e) {
      log.warn("could not accept an offer", { workItemId: id, error: reason(e) });
      if (e instanceof Unanswered) {
        await opts.office
          .decline(id, "The office did not answer the accept in time.")
          .catch(() => {});
      }

      return false;
    }
  }

  const onChatLane = (offer: Offer) => offer.workItem.kind === CHAT_KIND && !!opts.chatSession;

  /**
   * Runs the item with its kind marked for the credential commands, when it is on the work lane: a chat session beside
   * it changes nothing. A mark that cannot be written fails the item, so a review never runs unmarked.
   */
  async function inRound(offer: Offer, run: () => Promise<void>) {
    const rounds = onChatLane(offer) ? undefined : opts.rounds;
    rounds?.start(offer.workItem.kind);
    try {
      await run();
    } finally {
      rounds?.end();
    }
  }

  /** Runs an accepted item to its hand-back; a failure is reported to the office. */
  async function runAccepted(offer: Offer, abort: AbortController) {
    const id = offer.workItem.id;
    opts.profile?.changed();
    opts.usage?.setBusy(true);
    try {
      // Before the run starts, so the people who wrote the feedback see at once that it was taken.
      if (policyOn(opts.policies, "acknowledge.vcs")) {
        await acknowledgeFeedback(offer, opts.env.vcs, log);
      }

      await inRound(offer, () => work(offer, abort));
    } catch (e) {
      log.error("work item failed", { workItemId: id, error: reason(e) });
      await opts.office.fail(id, reason(e)).catch(() => {});
    } finally {
      running.delete(id);
      opts.usage?.setBusy(running.size > 0);
      opts.usage?.flush();
      // Handed back or failed: the status is idle now, or the next item.
      opts.profile?.changed();
    }
  }

  async function handle(offer: Offer) {
    const id = offer.workItem.id;
    // Offered again while it is still being taken or run (after a reconnect): it runs once.
    if (running.has(id)) {
      return;
    }

    const abort = new AbortController();
    running.set(id, abort);
    if (!(await accepted(id))) {
      running.delete(id);

      return;
    }

    if (stopping) {
      abort.abort();
    }

    await runAccepted(offer, abort);
  }

  const track = (p: Promise<void>) => {
    inFlight.add(p);
    void p.finally(() => inFlight.delete(p));
  };

  return {
    async run() {
      for await (const offer of until(opts.office.offers(), ended)) {
        if (closed()) {
          // Not accepted, so the office offers it again later.
          break;
        }

        opts.profile?.changed();
        if (onChatLane(offer)) {
          track(handle(offer));
        } else {
          // One work item at a time, in the order they came.
          workLane = workLane.then(() => (closed() ? undefined : handle(offer)));
          track(workLane);
        }
      }

      await Promise.all(inFlight);
    },

    async drain() {
      draining = true;
      end();
      await Promise.all(inFlight);
    },

    async stop() {
      stopping = true;
      end();
      for (const abort of running.values()) {
        abort.abort();
      }

      await Promise.all(inFlight);
    },
  };
}
