import { definePolicy, type NoticeSeen, type PolicyContext, type Proposal } from "@outstaff/policy";
import { NOT_PEER_REVIEW } from "./conditions.js";
import { handedIn } from "./hand-in.js";
import { handedOver, requesterOf } from "./handover.js";
import { escalatedNotice } from "./escalation.js";
import { drop, heldFor, noticePr, reviewPrs, said, seenOf } from "./notice-of.js";
import { nothingNew } from "./nothing-new.js";
import { A_REVIEW, PEER_REVIEWED, peerReviewed } from "./peer-approved.js";
import { underPeerReview } from "./peer-review.js";

/**
 * Whether the round's own result goes to a chat thread with the human: the hand-back names the chat members whose
 * threads the item came from or was attached from, where the chat desk posts its result.
 */
function inThread(ctx: PolicyContext, human: string): boolean {
  const members = ctx.event.data["chat"];
  const chat = ctx.options.humans?.find(
    (h) => h.identities.tracker === human || h.identities.vcs === human || h.name === human,
  )?.identities.chat;

  return Array.isArray(members) && chat !== undefined && members.includes(chat);
}

/**
 * Why a hand-back's notice is not sent: a peer still reviews a pull request of the ticket (the notice goes on its
 * approval), or the round put nothing new in front of the human.
 */
function notSent(ctx: PolicyContext, ticket: string, seen: NoticeSeen): string | undefined {
  const held = heldFor(ctx, ticket);
  if (held) {
    return `held for ${seen.human}: ${held}`;
  }

  const stale = nothingNew(ctx, ticket, seen);
  return stale ? `nothing new for ${seen.human}: ${stale}` : undefined;
}

/**
 * The human a hand-back as done puts the ticket in front of: the requester, who reviews it while it stays with the
 * agent, or the human the agent handed it over to.
 */
function handedTo(ctx: PolicyContext, ticket: string): string | undefined {
  if (handedOver(ctx, undefined).length === 0) {
    return requesterOf(ctx);
  }

  const assignee = ctx.state.assignee(ticket);
  return assignee?.kind === "human" ? assignee.id : undefined;
}

/** The words the notice leads with: the agent's message for the human, else its summary; none when both are empty. */
function wordsOf(ctx: PolicyContext): { text?: string } {
  const text = said(ctx.event.data["message"]) ?? said(ctx.event.data["summary"]);
  return text ? { text } : {};
}

/**
 * A hand-back as done puts the ticket in review, with the agent, for the requester to review (`hand_back_done`), or
 * leaves it with the human the agent handed it over to. A blocked hand-back goes to the PM, or the blocked agent tells
 * the requester itself.
 */
function handBack(ctx: PolicyContext): Proposal[] {
  const ticket = ctx.ticket as string;
  if (ctx.event.data["status"] !== "done" || ctx.state.ticketStatus(ticket) === "blocked") {
    return drop(
      "only a hand-back as done asks a human for review: a blocked one goes to the PM, or the blocked agent tells the requester itself (hand_back.blocked_notify)",
    );
  }

  const human = handedTo(ctx, ticket);
  if (!human) {
    return drop(
      `${ticket} goes to no human: it has no requester, or it was handed over to an agent`,
    );
  }

  // The round posts its result in a chat thread with the human: nothing more.
  const told = inThread(ctx, human);
  const seen = seenOf(ctx, ticket, human);
  const stale = told ? undefined : notSent(ctx, ticket, seen);
  const where = told ? ", in the chat thread the round reports to" : "";
  return [
    stale
      ? { type: "drop", reason: stale }
      : {
          type: "notify",
          as: ctx.event.actor.id,
          human,
          need: "review",
          ticket,
          prs: reviewPrs(ctx, ticket),
          ...wordsOf(ctx),
          ...(told ? { told } : {}),
          seen,
          reason: `${ctx.event.actor.id} handed ${ticket} back for ${human} to review${where}`,
        },
    ...handedInNotices(ctx),
  ];
}

/**
 * The item's other tickets the hand-back puts in review for the requester (`hand_back_done`): its sub-tickets in review
 * and the tickets of the pull requests it opened, one notice each, so the message lists them all.
 */
function handedInNotices(ctx: PolicyContext): Proposal[] {
  const human = requesterOf(ctx);
  if (!human) {
    return [];
  }

  const told = inThread(ctx, human);
  return handedIn(ctx).map((key): Proposal => {
    const held = told ? undefined : heldFor(ctx, key);
    return held
      ? { type: "drop", reason: `held for ${human}: ${held}` }
      : handedInNotice(ctx, key, human, told);
  });
}

/** The notice of one more ticket a hand-back puts in review for the requester. */
function handedInNotice(ctx: PolicyContext, key: string, human: string, told: boolean): Proposal {
  return {
    type: "notify",
    as: ctx.event.actor.id,
    human,
    need: "review",
    ticket: key,
    prs: reviewPrs(ctx, key),
    ...(told ? { told } : {}),
    reason: `${ctx.event.actor.id}'s hand-back of ${ctx.ticket} put ${key} in review for ${human}`,
  };
}

/** An agent gave a ticket in review or blocked to a human itself: a PM that cannot unblock it, for example. */
function assigned(ctx: PolicyContext): Proposal[] {
  const ticket = ctx.ticket as string;
  if (typeof ctx.event.data["echo"] === "string") {
    return drop("the echo of an office act: the event that caused it tells the human");
  }

  const assignee = ctx.state.assignee(ticket);
  const status = ctx.state.ticketStatus(ticket);
  if (assignee?.kind !== "human" || (status !== "review" && status !== "blocked")) {
    return drop(`${ticket} is not with a human in review or blocked`);
  }

  // The tracker may report the blocked agent's own hand-back assignment after a later one (the PM's), so the state no
  // longer shows it as the act's echo. Its hand-back decided who is told: the PM, or its own blocked report.
  if (status === "blocked" && ctx.state.blockedAgent(ticket) === ctx.event.actor.id) {
    return drop(`${ctx.event.actor.id} is blocked on ${ticket}: its hand-back decides who is told`);
  }

  return givenNotice(ctx, ticket, assignee.id, status);
}

/** The notice of a ticket an agent gave to a human; a review one waits while a peer reviews its pull request. */
function givenNotice(
  ctx: PolicyContext,
  ticket: string,
  human: string,
  status: "review" | "blocked",
): Proposal[] {
  const held = status === "review" ? heldFor(ctx, ticket) : undefined;
  if (held) {
    return drop(`held for ${human}: ${held}`);
  }

  return [
    {
      type: "notify",
      as: ctx.event.actor.id,
      human,
      need: status,
      ticket,
      prs: reviewPrs(ctx, ticket),
      reason: `${ctx.event.actor.id} gave ${ticket} (${status}) to ${human}`,
    },
  ];
}

/**
 * An agent's pull request opened for review (or a draft marked ready) waits for the requester of its ticket; while a
 * peer reviews it, the notice waits for the peer's approval.
 */
function opened(ctx: PolicyContext): Proposal[] {
  const author = ctx.person("author");
  const human = requesterOf(ctx);
  if ("skip" in author || !ctx.pr || !human) {
    return drop("no agent's pull request with a human to review it");
  }

  const held = underPeerReview(ctx, [ctx.pr]);
  if (held) {
    return drop(`held for ${human}: ${held}`);
  }

  return [
    {
      type: "notify",
      as: author.value,
      human,
      need: "review",
      ...(ctx.ticket ? { ticket: ctx.ticket } : {}),
      prs: [noticePr(ctx.pr)],
      reason: `${author.value} opened ${noticePr(ctx.pr).ref} for ${human} to review`,
    },
  ];
}

export const policy = definePolicy({
  id: "notify_human_on_handoff",
  summary:
    "When work lands on a human, the agent tells them in chat: its own message from the hand-back first (its summary when it gave none), then what is needed, with the pull request links and the ticket they are for: a hand-back as done that puts the ticket in review for them (the requester, or the human the agent handed it over to; the ticket stays with the agent), listing every ticket it puts in review (the item's sub-tickets in review and the tickets of the pull requests it opened too), a ticket in review or blocked that an agent gives to them, the PM's escalation of an unblock round only a human can finish (`agent.escalated`, which `escalated_to_requester` gives the ticket to the requester for): the blocked agent's question on the ticket, linked, then one line of the PM's own, unless the blocked agent told the requester itself (`policies.hand_back.blocked_notify: agent`), or an agent's pull request opened for review (or a draft marked ready), for the requester of its ticket. While a peer reviews an agent's pull request (`ready_to_peer` asked one and it has not approved; with reviews by path, each one asked), a review notice naming it waits: it goes when the last peer approves, to the human the ticket is with (else its requester), naming the peers who approved it, with a link to the last review and the review threads still open; or, when a peer's review reached `policies.review.max_rounds` without approving it, on that review, naming the rounds and the must-fix threads still open, for the human to decide; the author's later hand-backs are not held for that peer either. A peer whose request for changes still stands is woken to re-review all the same (decision 0045), and its approval tells the human again. With no peer review (peer review off, the author's role reviewed by no one, nobody eligible) it goes as before. It is a direct message, or a reply in the chat thread of the agent with that human the ticket's work is tied to (work filed or attached from chat, and its later rounds). Nothing more is sent for a round that posts its own result in a chat thread with that human, nor for a round that put nothing new in front of them: the ticket's pull requests are all merged with none open (a merge round on a pull request the human merged meanwhile), or it found the ticket in review and left no pull request open for review with a head they were not told of, such as a rebase that pushed nothing. The office batches one agent's messages to one human.",
  on: [
    "agent.handed_back",
    "agent.escalated",
    "ticket.assigned",
    "pr.opened",
    "pr.ready_for_review",
    "pr.review_submitted",
  ],
  when: {
    all: [
      // A peer's review round tells no human: the pull request and its ticket are the author's.
      NOT_PEER_REVIEW,
      {
        any: [
          {
            all: [
              { hand_back_status: ["done"] },
              { not: { ticket_status: ["blocked", "done", "canceled"] } },
            ],
          },
          {
            all: [
              { not: A_REVIEW },
              {
                any: [
                  {
                    all: [
                      { actor_kind: "agent" },
                      { assignee_kind: "human" },
                      { ticket_status: ["review", "blocked"] },
                    ],
                  },
                  { all: [{ pr_author_kind: "agent" }, { not: { pr_draft: true } }] },
                ],
              },
            ],
          },
          PEER_REVIEWED,
          // The PM's escalation of her unblock round: the ticket waits on a human.
          { all: [{ work_kind: ["unblock"] }, { ticket_status: ["blocked"] }] },
        ],
      },
    ],
  },
  decides:
    "notify the human in chat (a direct message, or a reply in the chat thread with them the ticket's work is tied to), as the agent: the requester on a hand-back as done (or the human the agent handed the ticket over to; nothing more when the round posts its own result in a chat thread with that human; nothing at all when the ticket's pull requests are all merged with none open, or the round found the ticket in review and left no pull request open for review with a head the last notice did not name), with every other ticket of the item the hand-back puts in review, the assignee when an agent gives a ticket in review or blocked to a human (not the echo of an office act, nor the agent blocked on it), the requester on the PM's escalation (`agent.escalated`: the blocked agent's question linked and her message's first line; not when the blocked agent told them itself, nor when the ticket is no longer with her or waits on another ticket), the requester of the ticket of an agent's pull request opened for review or marked ready; a review notice naming a pull request a peer reviews and has not approved waits, and goes on the peer's approval (`pr.review_submitted`) to the human the ticket is with, else its requester, or on the peer's review that reached `policies.review.max_rounds` without approving it; on `policies.notify_handoff`",
  decide(event, ctx) {
    if (event.type === "pr.review_submitted") {
      return peerReviewed(ctx);
    }

    if (event.type === "pr.opened" || event.type === "pr.ready_for_review") {
      return opened(ctx);
    }

    if (!ctx.ticket || event.actor.kind !== "agent") {
      return drop("no agent's change on a ticket");
    }

    if (event.type === "agent.escalated") {
      return escalatedNotice(ctx);
    }

    return event.type === "agent.handed_back" ? handBack(ctx) : assigned(ctx);
  },
});
