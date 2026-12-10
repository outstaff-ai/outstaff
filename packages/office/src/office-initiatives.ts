import type { PipelineEvent } from "@outstaff/policy";
import { initiativeFacts } from "./office-initiative-facts.js";
import type {
  FinishedInitiative,
  Initiatives,
  InitiativesOptions,
} from "./office-initiatives.types.js";

/** Where the office keeps, per initiative, the tickets it last raised `initiative.finished` for, across restarts. */
const MARK = "initiative_finished";

const CLOSED = new Set<string | undefined>(["done", "canceled"]);

/** The initiative's mark: which one, and the tickets it was raised for. */
const markOf = (f: FinishedInitiative) => ({
  ref: `${f.kind}:${f.id}`,
  tickets: f.tickets.toSorted().join(" "),
});

/**
 * Decision 0040: when a closed ticket finishes an initiative (decision 0032), the office raises `initiative.finished`
 * with the facts of it, and `initiative_done_to_pm` wakes the PM to summarise what it shipped. A milestone is finished
 * when every ticket of it the office knows is done or canceled. A parent ticket in no milestone is finished when it
 * and all of its sub-tickets are; one in a milestone is part of that milestone's summary. Raised once for a set of
 * tickets: a ticket added and closed later raises it again.
 */
export function createInitiatives(opts: InitiativesOptions): Initiatives {
  const { store, workState, pipeline, clock, logger } = opts;
  const closed = (key: string) => CLOSED.has(workState.ticketStatus(key));

  const milestoneOf = (ticket: string): FinishedInitiative | undefined => {
    const m = workState.initiativeOf(ticket);
    const tickets = m ? workState.initiativeTickets(m.id) : [];
    return m && tickets.every(closed)
      ? { kind: "milestone", id: m.id, title: m.title, tickets, anchor: ticket }
      : undefined;
  };

  /** A closed parent in no milestone, with sub-tickets; a parent in a milestone is part of it. */
  const closedParent = (key: string | undefined) =>
    key && closed(key) && !workState.initiativeOf(key) ? key : undefined;

  const parentOf = (ticket: string | undefined): FinishedInitiative | undefined => {
    const key = closedParent(ticket);
    const subs = key ? workState.subTickets(key) : [];
    return key && subs.length > 0 && subs.every(closed)
      ? {
          kind: "parent",
          id: key,
          title: workState.ticket(key)?.title ?? key,
          tickets: [key, ...subs],
          anchor: key,
        }
      : undefined;
  };

  /** The initiatives the ticket's closing finished: its milestone, itself as a parent, or its parent. */
  const finishedBy = (ticket: string) =>
    [milestoneOf(ticket), parentOf(ticket), parentOf(workState.parentOf(ticket))].filter(
      (f): f is FinishedInitiative => f !== undefined,
    );

  /** Whether the office raised it for these tickets already. */
  const raisedBefore = async (f: FinishedInitiative) => {
    const { ref, tickets } = markOf(f);
    const was = (await store.getSubject(MARK, ref))?.data as { tickets?: string } | undefined;
    return was?.tickets === tickets;
  };

  const raise = async (f: FinishedInitiative) => {
    if (await raisedBefore(f)) {
      logger.debug(`initiatives: ${f.kind} ${f.id} was summarised for these tickets already`);
      return;
    }

    const at = clock.now().toISOString();
    const event: PipelineEvent = {
      id: `office:initiative:${f.kind}:${f.id}:${at}`,
      type: "initiative.finished",
      at,
      subject: { ticket: f.anchor },
      actor: { kind: "automation", id: "office" },
      data: await initiativeFacts(opts, f, at),
    };

    logger.info(`initiatives: ${f.kind} ${f.id} finished: waking the PM on ${f.anchor}`);
    await pipeline.judge(event);
    const { ref, tickets } = markOf(f);
    await store.upsertSubject(MARK, ref, { tickets, at });
  };

  // One at a time: two closings at once must not raise the same initiative twice.
  let chain: Promise<unknown> = Promise.resolve();

  return {
    afterEvent(event) {
      // A close by an untrusted human finishes nothing: the pipeline dropped it.
      const ticket = event.subject.ticket;
      if (event.type !== "ticket.closed" || !ticket || event.data["untrusted"] === true) {
        return Promise.resolve();
      }

      const run = chain.then(async () => {
        try {
          for (const f of finishedBy(ticket)) {
            await raise(f);
          }
        } catch (error) {
          logger.warn("initiatives: could not check what a closed ticket finished", {
            ticket,
            error: String(error),
          });
        }
      });

      chain = run;
      return run;
    },
  };
}
