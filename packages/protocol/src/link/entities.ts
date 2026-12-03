import { z } from "zod";
import { itemSubjectSchema, itemUrlsSchema, time } from "./fields.js";
import { itemUsageSchema, runUsageSchema } from "./usage.js";

const runtimeField = z
  .string()
  .nullable()
  .describe("The runtime adapter that ran it, for example `claude`; null until the agent said.");

const modelField = z
  .string()
  .nullable()
  .describe(
    "The model that ran it: the concrete id the runtime reported, else the one the person is configured with; null when neither is known.",
  );

const itemFields = {
  id: z.string().describe("Id of the work item."),
  kind: z.string().describe("What the item is, for example `assigned` or `review_feedback`."),
  title: z.string(),
  subject: itemSubjectSchema,
};

/** The pipeline policy and event that queued an item. */
export const scheduledBySchema = z.strictObject({
  policy: z.string().describe("Id of the policy that decided the wake."),
  eventId: z.string().describe("Id of the event it decided on: the `id` of its trace."),
});

export const personSchema = z.strictObject({
  handle: z.string(),
  name: z.string(),
  role: z.string(),
  runtime: z
    .string()
    .describe(
      "The runtime adapter the person is configured with, for example `claude`: their own `runtime`, else the team's `integrations.runtime`.",
    ),
  level: z
    .string()
    .describe(
      "The person's level from `team.yaml` (`junior`, `mid`, `senior` or `principal`), which every person has. Their runtime adapter maps it to a model.",
    ),
  model: z
    .string()
    .nullable()
    .describe(
      "The model the person's agent last ran on, as it reported: the model their level maps to in their runtime adapter, or the concrete id behind it. The office has no runtime adapters, so it learns the model from the agent; null until the agent has run.",
    ),
  connected: z.boolean().describe("Whether the person's agent is connected to the office now."),
  counts: z
    .strictObject({
      queued: z.number().int().describe("Items waiting to run."),
      running: z.number().int().describe("Items running now."),
    })
    .describe("How much work the person has."),
  current: z
    .strictObject({
      ...itemFields,
      startedAt: time.nullable().describe("When the item's current run started."),
      runtime: runtimeField.describe("The runtime adapter running the current run, once it said."),
      level: z
        .string()
        .nullable()
        .describe(
          "The level the current run started on, as the agent said when it took the item; null until it did. After a level change it differs from the person's `level` until this run ends: a run is never interrupted, and the next one starts on the new level.",
        ),
      model: modelField.describe("The model of the current run, once known."),
      lastHeartbeat: time.describe("The item's latest sign of life."),
    })
    .nullable()
    .describe("The item the agent is working on; null when idle."),
  queue: z
    .array(
      z.strictObject({
        ...itemFields,
        priority: z.number().int().describe("Lower runs first."),
        trigger: z.enum(["human", "agent", "automation", "schedule"]),
        reason: z.string().describe("Why the item is queued, in words."),
        scheduledBy: scheduledBySchema
          .nullable()
          .describe(
            "The policy and event that queued it, when the event pipeline did; null otherwise.",
          ),
      }),
    )
    .describe("Queued items, in the order they run."),
});

/** A catalog role as the office knows it: its title and the levels it offers. */
export const linkRoleSchema = z.strictObject({
  role: z.string().describe("The role's id, as `people[].role` names it, for example `developer`."),
  title: z.string().describe("The role's title from the catalog, for example `Developer`."),
  levels: z
    .array(z.string())
    .describe(
      'The levels the role offers, lowest first, for example `["mid", "senior"]`. Each adds its own skill text on top of the levels below it. Empty for a role without levels, which takes any level and adds no level skill.',
    ),
});

const chatLinkField = z
  .enum(["filed", "attached", "about"])
  .describe(
    "How the session and the work are tied: the session filed the work (`ost ticket create` or `ost work queue` in the session), attached its request to it (`ost work attach`), or was a later message in the thread of that work.",
  );

/** One work item in full: what it is, its runs, and the end of its journal. */
export const itemSchema = z.strictObject({
  ...itemFields,
  urls: itemUrlsSchema.optional(),
  person: z.string(),
  status: z.enum(["queued", "active", "waiting", "done", "blocked", "canceled"]),
  priority: z.number().int(),
  trigger: z.enum(["human", "agent", "automation", "schedule"]),
  createdAt: time,
  updatedAt: time,
  scheduledBy: scheduledBySchema
    .nullable()
    .describe("The policy and event that queued it, when the event pipeline did."),
  usage: itemUsageSchema,
  runs: z
    .array(
      z.strictObject({
        startedAt: time,
        finishedAt: time.nullable(),
        outcome: z
          .string()
          .nullable()
          .describe("How the run ended, for example `done` or `blocked`."),
        error: z.string().nullable(),
        runtime: runtimeField,
        model: modelField,
        usage: runUsageSchema,
      }),
    )
    .describe("Every run, oldest first."),
  attached: z
    .array(
      z.strictObject({
        id: z.string().describe("Id of the work item."),
        kind: z.string(),
        title: z.string(),
        subject: itemSubjectSchema,
        how: chatLinkField,
      }),
    )
    .describe(
      "For a `chat` item: the person's work items the session filed, attached its request to, or was about, oldest first. Empty for any other item.",
    ),
  chatSessions: z
    .array(
      z.strictObject({
        id: z.string().describe("Id of the `chat` work item."),
        person: z.string(),
        startedAt: time.nullable().describe("When its first run started; null before it ran."),
        finishedAt: time
          .nullable()
          .describe("When its last run finished; null while it runs or before it ran."),
        how: chatLinkField,
      }),
    )
    .describe(
      "For any other item: the person's chat sessions that filed it, attached a request to it, or were about it, oldest first. Empty for a `chat` item.",
    ),
  journal: z
    .strictObject({
      entries: z.number().int().describe("How many entries the journal has."),
      latest: z
        .array(z.strictObject({ at: time, author: z.string(), text: z.string() }))
        .describe("The latest few entries, oldest first; long ones are cut."),
    })
    .describe("The item's journal, in short."),
});

/** A work item in a list: the item without its runs, its chat links and journal. */
export const itemSummarySchema = itemSchema.omit({
  runs: true,
  attached: true,
  chatSessions: true,
  journal: true,
});
