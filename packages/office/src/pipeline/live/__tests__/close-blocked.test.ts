import {
  createStaticWorkflowState,
  parseTeamConfig,
  type Logger,
  type TeamConfig,
  type WorkflowEvent,
} from "@outstaff/core";
import type { PipelineEvent } from "@outstaff/policy";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { manualClock } from "#/clock.js";
import { createMemoryTraceStore } from "#/pipeline/memory-traces.js";
import { closeBlockedOn } from "#/pipeline/live/close-blocked.js";
import { createLivePipeline } from "#/pipeline/live/live.js";
import type { LiveOptions } from "#/pipeline/live/live.types.js";
import { openStore, type Store } from "#/store/index.js";

const PR = "github.com/acme-example/shop#9";
const ON_PR = { type: "pr", ref: PR };
const ON_TICKET = { type: "ticket", ref: "ACME-144" };

function team(): TeamConfig {
  const r = parseTeamConfig({
    version: 2,
    team: { name: "acme" },
    catalog: { version: "1.0.0" },
    repos: [{ name: "shop", url: "github.com/acme-example/shop", kind: "primary" }],
    people: [
      { handle: "sam", name: "Sam", role: "developer", level: "mid" },
      { handle: "pia", name: "Pia", role: "pm", level: "mid" },
    ],
    integrations: {
      chat: { adapter: "slack" },
      vcs: { adapter: "github" },
      runtime: { adapter: "claude-agent-sdk" },
    },
  });

  if (!r.ok) {
    throw new Error(JSON.stringify(r.issues));
  }

  return r.config;
}

let store: Store;
let lines: string[];
let opts: LiveOptions;

beforeEach(async () => {
  const clock = manualClock();
  store = await openStore("sqlite::memory:", { now: () => clock.now() });
  lines = [];
  const logger: Logger = {
    debug() {},
    info: (m: string) => void lines.push(m),
    warn() {},
    error() {},
  };

  const workState = {
    ...createStaticWorkflowState({
      tickets: { "ACME-144": { status: "done", assignee: { id: "sam", kind: "agent" } } },
    }),
    ticket: () => undefined,
    prSubject: () => PR,
    heard: async () => {},
  };

  opts = {
    team: team(),
    store,
    workState: workState as never,
    scheduler: { enqueue: (input) => store.enqueue(input) },
    executor: { execute: async () => undefined },
    traces: createMemoryTraceStore(),
    clock,
    logger,
  };
});

afterEach(async () => {
  await store.close();
});

async function blocked(person: string, kind: string, subject?: { type: string; ref: string }) {
  const item = await store.enqueue({
    person,
    kind,
    title: `${kind}: x`,
    trigger: "agent",
    ...(subject ? { subject } : {}),
  });

  return store.updateItem(item.id, { status: "blocked" });
}

const statusOf = async (id: string) => (await store.getItem(id))?.status;

const event = (
  type: PipelineEvent["type"],
  subject: PipelineEvent["subject"],
  data: Record<string, unknown> = {},
): PipelineEvent => ({
  id: `e:${type}`,
  type,
  at: "2026-11-02T18:22:16.000Z",
  subject,
  actor: { kind: "human", id: "ada-admin" },
  data,
});

describe("closing the blocked work on a closed subject", () => {
  it("closes the blocked work on a merged pull request, and nothing else", async () => {
    await store.upsertSubject("pr", PR, { state: "merged" });
    await store.upsertSubject("ticket", "ACME-7", { key: "ACME-7", status: "done", labels: [] });
    const onPr = await blocked("sam", "ci_failed", ON_PR);
    const elsewhere = await blocked("sam", "assigned", { type: "ticket", ref: "ACME-7" });
    const bare = await blocked("sam", "task");

    const closed = await closeBlockedOn(
      event("pr.merged", { pr: { repo: { owner: "acme-example", name: "shop" }, number: 9 } }),
      opts,
    );

    expect(closed).toEqual([onPr.id]);
    expect(await statusOf(onPr.id)).toBe("canceled");
    expect(await statusOf(elsewhere.id)).toBe("blocked");
    expect(await statusOf(bare.id)).toBe("blocked");
  });

  it("closes the blocked work on a closed ticket and its closed pull requests, of every agent", async () => {
    await store.upsertSubject("pr", PR, { state: "closed", ticket: "ACME-144" });
    await store.upsertSubject("ticket", "ACME-144", {
      key: "ACME-144",
      status: "canceled",
      labels: [],
    });

    const own = await blocked("sam", "assigned", ON_TICKET);
    const pm = await blocked("pia", "unblock", ON_TICKET);
    const onPr = await blocked("sam", "rebase", ON_PR);
    const closed = await closeBlockedOn(event("ticket.closed", { ticket: "ACME-144" }), opts);
    expect(closed.toSorted()).toEqual([own.id, pm.id, onPr.id].toSorted());
  });

  it("closes nothing on an event that closes nothing", async () => {
    await store.upsertSubject("ticket", "ACME-144", {
      key: "ACME-144",
      status: "done",
      labels: [],
    });

    const own = await blocked("sam", "assigned", ON_TICKET);
    expect(await closeBlockedOn(event("ticket.moved", { ticket: "ACME-144" }), opts)).toEqual([]);
    expect(await statusOf(own.id)).toBe("blocked");
  });

  it("closes it when the live pipeline judges the close, though no policy stops the work", async () => {
    await store.upsertSubject("ticket", "ACME-144", {
      key: "ACME-144",
      status: "done",
      labels: [],
    });

    const own = await blocked("sam", "assigned", ON_TICKET);
    const queued = await store.enqueue({
      person: "sam",
      kind: "ticket_comment",
      title: "x",
      trigger: "human",
      subject: ON_TICKET,
    });

    // Closed as done by an automation: `closed_stops_work` stops nothing.
    const closing: WorkflowEvent = {
      type: "ticket.closed",
      subject: { ticket: "ACME-144" },
      actor: { kind: "automation", id: "workstate" },
      data: { status: "done", closedBy: { kind: "automation", id: "tracker-bot" } },
    };

    const trace = await createLivePipeline(opts).handle(closing, {
      source: "workstate",
      externalId: "c1",
    });

    expect(trace?.decisions).toMatchObject([{ type: "drop", policy: "closed_stops_work" }]);
    expect(await statusOf(own.id)).toBe("canceled");
    expect(await statusOf(queued.id)).toBe("queued");
    expect((await store.readJournal(own.id)).map((j) => j.text)).toEqual([
      "Closed: ACME-144 was closed as done, so this blocked work is moot.",
    ]);

    expect(lines).toContain(
      `closed blocked work item ${own.id} for sam: ACME-144 was closed as done`,
    );
  });
});
