import type { ReplayScenario, ReplayWorld } from "#/pipeline/replay/replay.types.js";
import { at, ev, ROLES, ticket } from "./build.js";

const board: ReplayWorld = {
  tickets: {
    "ACME-150": ticket("ready", "sam"),
    "ACME-151": ticket("ready", "sam"),
    "ACME-152": ticket("backlog", "noor"),
    "ACME-153": ticket("ready", "ada.admin"),
    "ACME-154": ticket("review", "ada.admin", { lastWorker: "sam" }),
  },
  roles: ROLES,
};

const working: ReplayWorld = {
  ...board,
  tickets: {
    ...board.tickets,
    "ACME-150": ticket("active", "sam"),
    "ACME-123": ticket("done", "sam"),
  },
};

export const assignments: ReplayScenario = {
  title: "Tickets assigned and moved, by a human and by the agent itself",
  steps: [
    {
      event: ev(
        "s4-assigned-by-human",
        "ticket.assigned",
        "ada.admin",
        { ticket: "ACME-150" },
        at(200),
      ),
      world: board,
    },
    {
      event: ev("s4-self-assigned", "ticket.assigned", "sam", { ticket: "ACME-151" }, at(201)),
      world: board,
    },
    {
      event: ev(
        "s4-created-assigned",
        "ticket.created",
        "ada.admin",
        { ticket: "ACME-152" },
        at(202),
      ),
      world: board,
    },
    {
      event: ev(
        "s4-assigned-to-human",
        "ticket.assigned",
        "ada.admin",
        { ticket: "ACME-153" },
        at(203),
      ),
      world: board,
    },
    {
      event: ev("s4-moved-active", "ticket.moved", "ada.admin", { ticket: "ACME-150" }, at(204), {
        from: "ready",
        to: "active",
      }),
      world: working,
    },
    {
      event: ev("s4-moved-takeback", "ticket.moved", "ada.admin", { ticket: "ACME-154" }, at(205), {
        from: "review",
        to: "active",
      }),
      world: {
        ...working,
        tickets: {
          ...working.tickets,
          "ACME-154": ticket("active", "ada.admin", { lastWorker: "sam" }),
        },
      },
    },
    {
      event: ev("s4-moved-review", "ticket.moved", "ada.admin", { ticket: "ACME-150" }, at(206), {
        from: "active",
        to: "review",
      }),
      world: { ...working, tickets: { ...working.tickets, "ACME-150": ticket("review", "sam") } },
    },
  ],
};

export const ticketComments: ReplayScenario = {
  title: "Comments on tickets",
  steps: [
    {
      event: ev("s10-comment", "ticket.commented", "ada.admin", { ticket: "ACME-150" }, at(210), {
        body: "The empty state should link to the catalog.",
      }),
      world: working,
    },
    {
      event: ev("s10-mention", "ticket.commented", "ada.admin", { ticket: "ACME-150" }, at(211), {
        body: "@mira can you check the event names first?",
        mentions: ["mira"],
      }),
      world: working,
    },
    {
      event: ev(
        "s10-handed-back-ticket",
        "ticket.commented",
        "ada.admin",
        { ticket: "ACME-154" },
        at(212),
        {
          body: "Still shows the old price after a refresh.",
        },
      ),
      world: working,
    },
    {
      event: ev("s10-agent-comment", "ticket.commented", "sam", { ticket: "ACME-150" }, at(213), {
        body: "Started: the catalog link needs the new route.",
      }),
      world: working,
    },
    {
      event: ev(
        "s10-done-ticket",
        "ticket.commented",
        "ada.admin",
        { ticket: "ACME-123" },
        at(214),
        {
          body: "Thanks, works well.",
        },
      ),
      world: working,
    },
  ],
};

const devops = (status: "active" | "blocked", to: string): ReplayWorld => ({
  tickets: { "ACME-195": ticket(status, to) },
  roles: ROLES,
});

/**
 * The PM answers a blocked agent's questions in a comment that mentions it, and assigns the ticket back, in one go.
 * The office reads both after the assignment: the mention is of the ticket's assignee, so it carries no teammate's
 * limits, and the two wakes fold into one run of the assignment's kind, with the comment as its feedback.
 */
export const answeredAndAssigned: ReplayScenario = {
  title: "The PM answers a blocked ticket in a mention and gives it back: one assigned round",
  steps: [
    {
      event: ev("s13-blocked", "agent.handed_back", "kofi", { ticket: "ACME-195" }, at(270), {
        status: "blocked",
        kind: "assigned",
        workItem: "item-s13",
        before: { status: "active" },
      }),
      world: devops("active", "kofi"),
    },
    {
      event: ev("s13-answer", "ticket.commented", "priya", { ticket: "ACME-195" }, at(275), {
        body: "@kofi 1. eu-west-1. 2. The staging bucket. 3. Nightly.",
        mentions: ["kofi"],
      }),
      world: devops("blocked", "kofi"),
    },
    {
      event: ev("s13-assigned", "ticket.assigned", "priya", { ticket: "ACME-195" }, at(275, 1)),
      world: devops("blocked", "kofi"),
    },
  ],
};

const CHECKOUT = { id: "7", title: "Checkout", status: "active" as const };
const LATER = { id: "8", title: "Loyalty", status: "planned" as const };

/** ACME-220 closed: each of these waited in the backlog on it, in a different initiative. */
const backlog: ReplayWorld = {
  tickets: {
    "ACME-220": ticket("done", "sam"),
    "ACME-221": ticket("backlog", "sam", { initiative: CHECKOUT }),
    "ACME-222": ticket("backlog", undefined, { initiative: CHECKOUT }),
    "ACME-223": ticket("backlog", "sam", { initiative: LATER }),
    "ACME-224": ticket("backlog", "noor", { parent: "ACME-225" }),
    "ACME-225": ticket("active", "noor"),
  },
  roles: ROLES,
};

const unblocked = (id: string, key: string, second: number) =>
  ev(id, "ticket.unblocked", "workstate", { ticket: key }, at(760, second), {
    blocker: "ACME-220",
    closedBy: { kind: "human", id: "ada-admin" },
  });

/**
 * A human closes a ticket that four backlog tickets wait on (decision 0032). Those of an approved initiative start:
 * the one an agent holds moves to ready and its agent is woken, the one nobody holds goes to the PM; the one of a
 * planned milestone stays in the backlog.
 */
export const backlogUnblocked: ReplayScenario = {
  title: "Backlog tickets whose blocker closed: approved initiatives start, others wait",
  steps: [
    { event: unblocked("s18-active-milestone", "ACME-221", 0), world: backlog },
    { event: unblocked("s18-nobody-holds-it", "ACME-222", 1), world: backlog },
    { event: unblocked("s18-planned-milestone", "ACME-223", 2), world: backlog },
    { event: unblocked("s18-parent-started", "ACME-224", 3), world: backlog },
  ],
};
