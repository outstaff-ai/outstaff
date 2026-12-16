import { PortError } from "@outstaff/core";
import { z } from "zod";
import { defineVerb, result } from "./define.js";
import type { DeclaredHandBack, HandBackTarget } from "./types.js";

/** What the result line adds for the words the agent gave with the status. */
const withWords = (input: { message?: string | undefined; afterMerge?: string | undefined }) =>
  [
    input.message ? ", with your message" : "",
    input.afterMerge
      ? ", and you are woken to take the next step once the pull request merges"
      : "",
  ].join("");

/** The round's checks, in order; the first that refuses, once, says why. */
const refusal = async (
  item: HandBackTarget,
  input: { status: DeclaredHandBack; message?: string | undefined; nothingToKeep: boolean },
) =>
  item.lessons.check(input.nothingToKeep) ??
  item.recipient.check(input.message) ??
  (await item.ticket.check(input.status));

export const handBack = defineVerb({
  name: "handback",
  summary: "Say how the work item ends when this round stops, and what to tell the human.",
  description:
    "States the hand-back of the work item you are on; the last one you state counts, with its message. --message is sent in chat to the human the work goes to, who reviews or decides: write to them as 'you', never by name or in the third person, in your own words and a line or two: what changed since they last looked, then what to look at first, or the decision you need from them. Answer a review point by point on the pull request, never in the message. Leave out how you worked (that you handed back, pushed, or ran the checks). The chat notice that gives them the work leads with it; the office adds what is needed after it ('Ready for your review: ...' or 'Blocked, needs you: ...') with the pull request and ticket links, so do not say it is ready for review, nor which pull request or ticket it is. Link anything else you mention. Without it, the notice leads with your final message. When the ticket has more to do once your pull request merges (the next pull request of the ticket, say), and your message says so, add --after-merge with that step: the office keeps the ticket open when the pull request merges and its merge checks pass, and wakes you to take the step; without it, that merge closes the ticket. done: there is a result to review (a pull request open for review, a document linked, the ticket moved to review with your answer) or the work is finished (the ticket closed); a round that leaves none is not done. blocked: nothing more can be done until someone decides or answers (a human or a teammate, even one who already has the question, or a sub-ticket that is itself blocked), or anything else outside your control; say what and from whom in a comment first, and lead the message with what is needed from whom, never 'I am blocked'. In an unblock round (a teammate's blocked ticket you hold to unblock), blocked means only a human can unblock it: the office gives the ticket to the requester and sends them the blocked agent's question from the ticket, linked, with the first line of --message as yours (what you checked or propose); write no comment that asks them, and the round ends done. silent: the round needed nothing handed on (a comment or mention that asks nothing of you, a merge that waits, a ticket that waits on a human's review or on sub-tickets in review or with an agent); the ticket is put back as the round found it, and is not given to you again until someone else acts on it. Waiting on a review is not blocked; waiting on an answer is. A second silent hand-back of a ticket nobody else acted on since is taken as blocked. Work on a ticket finishes silently only while everything open on it is in flight (its pull requests open for review, its sub-tickets in review or with an agent); the office takes any other as blocked, and a blocked hand-back on such a ticket as silent. Without it, a round with a result is done, a round of those kinds without one is silent, and any other is told it has nothing to review. To wait for another agent, ask it with ost ask instead. In a round with something to learn from (a trusted human commented or reviewed, a teammate reviewed or commented on your pull request, or you reviewed a teammate's), a hand-back with no note changed in the round is refused once: keep the lesson with ost note add or ost note update (a trusted human's as theirs; a teammate's only when you judged it sound and acted on it, or you both agreed, in your own words), or hand back again with --nothing-to-keep. In a round that resumes a ticket you handed back as blocked (a comment on it, or it was unblocked), a done or silent hand-back is refused once while that ticket is still blocked or with a human outside review: when the work goes on, move it to active and assign it to yourself (also as the active parent of sub-tickets the work goes on in), else hand back blocked. A blocked hand-back of your ticket with no pull request of its own yet, whose open blockers each have a pull request open for review, is refused once: code in an open pull request is a stack, not a block (process/ticket-lifecycle.md); hand back blocked again only for what a branch cannot hold, such as its deploy or a decision. A message that names the human it goes to (their name, first name or a handle, when the office says who they are) is refused once: write it to them as 'you', or hand back again with the same message when the word does not mean them.",
  input: z.strictObject({
    status: z.enum(["done", "blocked", "silent"]).describe("How the work item ends."),
    message: z
      .string()
      .trim()
      .min(1)
      .max(100_000)
      .optional()
      .describe(
        "Your message, sent in chat to the human the work goes to, written to them as 'you', never by name: a line or two on what changed since they last looked, then what to look at first or the decision you need from them.",
      ),
    afterMerge: z
      .string()
      .trim()
      .min(1)
      .max(2000)
      .optional()
      .describe(
        "With done, on a ticket that has more to do once your pull request merges: that step, in a line (for example the next pull request). The merge then leaves the ticket open and wakes you to take it.",
      ),
    nothingToKeep: z
      .boolean()
      .default(false)
      .describe(
        "In a round with something to learn from (a trusted human's or a teammate's feedback, or a review you ran): there is nothing lasting to keep in your notes.",
      ),
  }),
  args: ["status"],
  examples: [
    'ost handback done --message "Own preview step and top-level env, as in [acme/app#68](https://github.example/acme/app/pull/68); look at the cache key first."',
    'ost handback blocked --message "Needs one of these from you: the staging key, or a go-ahead to mock the payment service."',
    'ost handback done --message "First of two: the new image." --after-merge "Open the pull request that points the runner at the new image."',
    "ost handback done --nothing-to-keep",
    "ost handback silent",
  ],
  async run(env, input) {
    const item = env.handBack;
    if (!item) {
      throw new PortError("invalid", "Only a work item hands back; there is none here.");
    }

    if (input.afterMerge && input.status !== "done") {
      throw new PortError(
        "invalid",
        "--after-merge goes with done: the pull request it follows is open for review or merging.",
      );
    }

    const refused = await refusal(item, input);
    if (refused) {
      throw new PortError("invalid", refused);
    }

    const { message, afterMerge } = input;
    item.declare(input.status, { message, afterMerge });
    return result(
      [`The item is handed back as ${input.status} when the round ends${withWords(input)}.`],
      {
        status: input.status,
        ...(message ? { message } : {}),
        ...(afterMerge ? { afterMerge } : {}),
      },
      [],
    );
  },
});
