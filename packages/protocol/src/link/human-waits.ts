import { z } from "zod";
import { time } from "./fields.js";

export const HUMAN_WAIT_KINDS = ["review", "merge", "answer"] as const;

const humanSchema = z.strictObject({
  id: z
    .string()
    .describe("How the tracker or the code host knows the human, as the office recorded it."),
  name: z
    .string()
    .nullable()
    .describe("Their name from `humans` in the team file; null when no entry there matches `id`."),
});

const ticketSchema = z.strictObject({
  key: z.string(),
  title: z.string(),
  status: z
    .string()
    .nullable()
    .describe("Its canonical status, for example `review` or `blocked`; null when unknown."),
  url: z.string().optional(),
});

const prSchema = z.strictObject({
  ref: z.string().describe("The pull request as `host/owner/name#number`."),
  title: z.string(),
  url: z.string().optional(),
  approved: z.boolean().describe("A trusted human approved it, and no request for changes stands."),
});

/** One thing that waits on a human: a ticket or pull request to review or merge, or a question to answer. */
export const humanWaitSchema = z.strictObject({
  waitsFor: z
    .enum(HUMAN_WAIT_KINDS)
    .describe(
      "What the human is to do: `review` the work handed back (a ticket in review, or an agent's pull request without a ticket), `merge` it (each of its open pull requests approved, and agents do not merge them), or `answer` a question that blocks a ticket.",
    ),
  ticket: ticketSchema.nullable().describe("The ticket; null for a pull request without one."),
  prs: z
    .array(prSchema)
    .describe(
      "The open pull requests that wait with it, not drafts: the ticket's, or the one pull request without a ticket. Empty when nothing is open, for example a document or an answer handed back for review.",
    ),
  agent: z
    .string()
    .nullable()
    .describe(
      "Handle of the agent whose work waits: the one the ticket is assigned to or last worked on it, or the pull request's author; null when the office does not know.",
    ),
  humans: z
    .array(humanSchema)
    .describe(
      "Who it waits on: the human the ticket is with, the requester (the trusted human who assigned it or sent it back), or the humans an agent asked. Empty when any trusted human may act.",
    ),
  since: time.describe(
    "Since when it waits: when the ticket entered its status, when the question was asked or escalated, or, for a pull request without a ticket, when the office first read it ready for review, or approved for a merge (the code host's update time on that read).",
  ),
  question: z
    .string()
    .optional()
    .describe("For `answer`: a link to the comment that asks, when the office has one."),
});

export const humanWaitsResultSchema = z.strictObject({
  at: time,
  waits: z.array(humanWaitSchema).describe("Oldest first, by `since`."),
});
