import type { ItemContext } from "./prompt.js";
import { handBack } from "./handback.js";
import type { Script } from "./scripts.js";

/** What a capacity wake lists (decision 0032): the tickets that may start, and the initiatives a human could start. */
export interface CapacityLists {
  startable: { ticket: string; assignee?: string }[];
  candidates: { label: string; tickets: string[] }[];
}

const STARTABLE = "Backlog tickets of approved initiatives that may start now:";
const CANDIDATES =
  "Initiatives no human approved yet that are not fully blocked (their tickets that may start):";

/** The `- ` lines right under a heading of the instruction; `none` ends the list at once. */
function listUnder(prompt: string, heading: string): string[] {
  const at = prompt.indexOf(`${heading}\n`);
  if (at < 0) {
    return [];
  }

  const lines = prompt.slice(at + heading.length + 1).split("\n");
  const end = lines.findIndex((l) => !l.startsWith("- "));
  return lines.slice(0, end < 0 ? lines.length : end).map((l) => l.slice(2));
}

/** The capacity wake's lists, from its instruction in the prompt; nothing for any other prompt. */
export function parseCapacity(prompt: string): Pick<ItemContext, "capacity"> {
  if (!prompt.includes(STARTABLE)) {
    return {};
  }

  const startable = listUnder(prompt, STARTABLE).map((l) => {
    const assignee = /, with (\S+)\)$/.exec(l)?.[1];
    return { ticket: /^(\S+):/.exec(l)?.[1] ?? l, ...(assignee ? { assignee } : {}) };
  });

  const candidates = listUnder(prompt, CANDIDATES).map((l) => {
    const [label, tickets] = l.split(/: (?=[^:]*$)/);
    return { label: label!, tickets: (tickets ?? "").split(", ").filter(Boolean) };
  });

  return { capacity: { startable, candidates } };
}

/** `milestone Wish lists (7)` is the milestone Wish lists. */
const titleOf = (label: string) => /^milestone (.+) \(\S+\)$/.exec(label)?.[1] ?? label;

/**
 * The PM's look at the backlog when the team has capacity. Approved work first: each ticket that may start is
 * assigned to a developer and moved to ready, and she says so once on the first. With none, she proposes the first
 * initiative listed to the human on its first ticket, with a `Proposal:` comment, and moves nothing.
 */
export async function* capacity(ctx: ItemContext): Script {
  const lists = ctx.capacity ?? { startable: [], candidates: [] };
  if (lists.startable.length > 0) {
    for (const t of lists.startable) {
      if (!t.assignee) {
        yield {
          type: "tool",
          tool: "ticket_assign",
          input: { key: t.ticket, to: "role:developer" },
        };
      }

      yield { type: "tool", tool: "ticket_move", input: { key: t.ticket, to: "ready" } };
    }

    const keys = lists.startable.map((t) => t.ticket).join(", ");
    yield {
      type: "tool",
      tool: "ticket_comment",
      input: {
        key: lists.startable[0]!.ticket,
        body: `Started ${keys}: the team had capacity, and its initiative is approved.`,
      },
    };

    return `Started ${keys}.`;
  }

  const next = lists.candidates[0];
  if (!next?.tickets[0]) {
    yield* handBack({ status: "silent" });
    return "Nothing in the backlog to start or propose.";
  }

  yield {
    type: "tool",
    tool: "ticket_comment",
    input: {
      key: next.tickets[0],
      body: `Proposal: start ${titleOf(next.label)} next: ${next.tickets.join(", ")} for the developer. The team has capacity and nothing approved is left. I recommend it. @ada-admin please approve or decline.`,
    },
  };

  return `Proposed ${titleOf(next.label)} to ada-admin; nothing moved.`;
}

/**
 * The human's `Approved: start <milestone>` answer to the PM's proposal on a ticket: as their word, she makes the
 * milestone active, then starts the ticket for a developer. Undefined for any other comment.
 */
export function approvedProposal(ctx: ItemContext, key: string, body: string): Script | undefined {
  const title = /^Approved: start (.+?)\.?$/m.exec(body)?.[1];
  return ctx.answersAsker && title ? startApproved(key, title) : undefined;
}

async function* startApproved(key: string, title: string): Script {
  const listed = yield { type: "tool", tool: "milestone_list", input: {} };
  const id = new RegExp(`^- (\\S+) \\[\\w+\\] ${title}:`, "m").exec(listed)?.[1];
  if (!id) {
    throw new Error(`No milestone ${title} is listed.`);
  }

  yield { type: "tool", tool: "milestone_status", input: { id, to: "active" } };
  yield { type: "tool", tool: "ticket_assign", input: { key, to: "role:developer" } };
  yield { type: "tool", tool: "ticket_move", input: { key, to: "ready" } };
  yield {
    type: "tool",
    tool: "ticket_comment",
    input: { key, body: `Started ${title} as approved: ${key} is ready for the developer.` },
  };

  yield* handBack({ status: "silent" });
  return `Started ${title} (${id}) and ${key}.`;
}
