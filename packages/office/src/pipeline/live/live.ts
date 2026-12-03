import { configurePipeline } from "#/pipeline/configure.js";
import { evaluatePipeline } from "#/pipeline/evaluate.js";
import { toPipelineEvent } from "#/pipeline/from-workflow.js";
import type { Act, Decision, Notify, Wake } from "#/pipeline/decisions.types.js";
import type { PipelineEvent } from "@outstaff/policy";
import type { PipelineRunner } from "#/pipeline/runner.types.js";
import type { PipelineState } from "#/pipeline/state.types.js";
import type { WorkItem } from "#/store/types.js";
import { loadByPerson } from "#/messaging/roster.js";
import { withWorkload } from "./workload.js";
import type { LiveOptions } from "./live.types.js";
import { closeBlockedOn } from "./close-blocked.js";
import { stopWork } from "./stop.js";
import { enqueueWake } from "./wake.js";

/** The decisions the agents carry out: acts, and notices to humans. */
const handedOn = (d: Decision): d is Act | Notify => d.type === "act" || d.type === "notify";

/**
 * The pipeline deciding on every event: each event is judged and traced, its wakes are queued, its acts carried out
 * and its stops made, and the blocked work on a subject it closed is closed. Errors propagate, so intake delivers the
 * event again; the trace, the queue, the acts, the stops and the closing are all idempotent per event.
 */
export function createLivePipeline(opts: LiveOptions): PipelineRunner {
  const { traces, clock, logger, executor, workState: state } = opts;
  const { policies, options, issues } = configurePipeline(
    opts.team,
    opts.policies,
    opts.capabilities,
  );

  for (const issue of issues) {
    logger.warn(`pipeline: ${issue}`);
  }

  /**
   * The agent makes an act; the office reads its tickets again when the agent answers (see the act desk). A notice is
   * held a moment, merged with the human's other notices, then sent by the agent as one direct message.
   */
  const handOn = async (d: Act | Notify, event: { id: string; at: string }) => {
    await (d.type === "act"
      ? executor.execute(d, event.id)
      : opts.notices?.add(d, event.id, event.at));
  };

  /**
   * Wakes are queued one at a time: finding the live item a wake joins and queuing a new one is one step, so two events
   * judged at once (a ticket created for an agent and the idle pull after its hand-back) never queue two items for one
   * subject.
   */
  let wakes: Promise<unknown> = Promise.resolve();
  const queueWake = (d: Wake, event: PipelineEvent) => {
    const run = wakes.then(() => enqueueWake(d, event, opts));
    wakes = run.catch(() => undefined);
    return run;
  };

  /** Queues a wake, and notes on its decision, and in the log, the item it queued, joined or took over. */
  const queueTraced = async (d: Wake, event: PipelineEvent) => {
    const { itemId, folded, tookOver } = await queueWake(d, event);
    Object.assign(d, { itemId }, folded ? { folded } : {}, tookOver ? { tookOver } : {});
    const did = folded && !tookOver ? "folded the wake into" : "queued";
    const over = tookOver ? `, taking over work item ${tookOver}` : "";
    logger.info(`pipeline: ${did} work item ${itemId} for ${d.person} (${d.kind})${over}`);
  };

  /**
   * The work state as policies read it, with how busy each agent is. Items on the event's pull request are left out,
   * so judging it again, after a redelivery, picks the same reviewer as the first time.
   */
  const policyState = async (event: PipelineEvent): Promise<PipelineState> => {
    const pr = event.subject.pr && state.prSubject(event.subject.pr);
    const onPr = (item: WorkItem) => pr !== undefined && item.subject?.ref === pr;
    return withWorkload(state, await loadByPerson(opts.store, onPr));
  };

  const runner: PipelineRunner = {
    async handle(raw, meta) {
      const event = toPipelineEvent(raw, meta, clock.now().toISOString());
      if (!event) {
        return undefined;
      }

      // The tracker's echo of an office act carries the act's id, and wakes no one (see the invariants).
      const echo = await opts.echoOf?.(event, await policyState(event));
      return runner.judge(echo ? { ...event, data: { ...event.data, echo } } : event);
    },

    async judge(event) {
      const trace = evaluatePipeline(event, await policyState(event), policies, options);
      await traces.record(trace);
      // Judged on the state before it: a silent hand-back holds its ticket from the idle pull only after.
      await state.heard(event);
      let queued = false;
      for (const d of trace.decisions) {
        if (d.type === "stop") {
          const { canceled, noticed } = await stopWork(d, event, opts);
          Object.assign(d, { canceled, noticed });
          queued = true;
          continue;
        }

        if (handedOn(d)) {
          await handOn(d, event);
          continue;
        }

        if (d.type === "wake") {
          await queueTraced(d, event);
          queued = true;
        }
      }

      // The trace says which item each wake queued, and what each stop canceled.
      if (queued) {
        await traces.record(trace);
      }

      // Bookkeeping outside the decisions: blocked work on a subject that closed is moot, whoever closed it.
      await closeBlockedOn(event, opts);
      return trace;
    },
  };

  return runner;
}
