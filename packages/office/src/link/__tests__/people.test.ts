import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { WAKE_SUBJECT } from "#/pipeline/live/wake.js";
import { openStore, type Store } from "#/store/index.js";
import { listPeople, peopleSnapshot } from "#/link/people.js";

describe("listPeople", () => {
  let store: Store;
  beforeEach(async () => {
    store = await openStore("sqlite::memory:");
  });

  afterEach(async () => {
    await store.close();
  });

  it("gives each person's runtime, level, last model, connection, current item with its run, and queue in run order with why", async () => {
    const team = {
      integrations: { runtime: { adapter: "claude" } },
      people: [
        { handle: "sam", name: "Sam Duarte", role: "developer", level: "senior" },
        {
          handle: "noor",
          name: "Noor Haddad",
          role: "developer",
          level: "senior",
          runtime: { adapter: "scripted" },
        },
        { handle: "kofi", name: "Kofi Mensah", role: "devops", level: "mid" },
      ] as never,
    } as never;

    const active = await store.enqueue({
      person: "sam",
      kind: "assigned",
      title: "assigned: ACME-1",
      trigger: "human",
      subject: { type: "ticket", ref: "ACME-1" },
    });

    await store.activateItem(active.id);
    const run = await store.startRun(active.id);
    // Sam was promoted while working: the run goes on at the level it started on.
    await store.tagRun(active.id, { runtime: "claude", level: "mid", model: "opus" });
    const later = await store.enqueue({
      person: "sam",
      kind: "review_feedback",
      title: "review feedback: PR #9",
      trigger: "human",
      priority: 50,
      position: 7,
    });

    const tie = await store.enqueue({
      person: "sam",
      kind: "asked",
      title: "asked: ACME-3",
      trigger: "agent",
      priority: 50,
      position: 7,
    });

    const first = await store.enqueue({
      person: "sam",
      kind: "ci_failed",
      title: "ci failed: PR #9",
      trigger: "automation",
      priority: 20,
    });

    await store.upsertSubject(WAKE_SUBJECT, first.id, {
      event: "workstate:pr.ci_failed:x",
      policy: "ci_failed_to_author",
    });

    const busy = await store.enqueue({
      person: "noor",
      kind: "assigned",
      title: "assigned: ACME-4",
      trigger: "human",
    });

    await store.activateItem(busy.id);

    // Kofi is idle: his model is the one his latest run reported; a run that reported none is skipped.
    const older = await store.enqueue({
      person: "kofi",
      kind: "assigned",
      title: "a",
      trigger: "human",
    });

    await store.activateItem(older.id);
    const olderRun = await store.startRun(older.id);
    await store.tagRun(older.id, { runtime: "claude", model: "sonnet" });
    await store.finishRun(olderRun.id, { outcome: "ok" });
    await store.updateItem(older.id, { status: "done" });
    const newer = await store.enqueue({
      person: "kofi",
      kind: "asked",
      title: "b",
      trigger: "agent",
    });

    await store.activateItem(newer.id);
    const newerRun = await store.startRun(newer.id);
    await store.finishRun(newerRun.id, { outcome: "ok" });
    await store.updateItem(newer.id, { status: "done" });

    const item = (
      i: { id: string; kind: string; title: string },
      extra: Record<string, unknown>,
    ) => ({
      id: i.id,
      kind: i.kind,
      title: i.title,
      subject: null,
      ...extra,
    });

    expect(await listPeople({ team, store, connected: () => ["sam"] })).toEqual([
      {
        handle: "sam",
        name: "Sam Duarte",
        role: "developer",
        runtime: "claude",
        level: "senior",
        model: "opus",
        connected: true,
        counts: { queued: 3, running: 1 },
        current: {
          ...item(active, {}),
          subject: { type: "ticket", ref: "ACME-1" },
          startedAt: run.startedAt,
          runtime: "claude",
          level: "mid",
          model: "opus",
          lastHeartbeat: expect.any(String),
        },
        queue: [
          item(first, {
            priority: 20,
            trigger: "automation",
            reason: "policy ci_failed_to_author on event workstate:pr.ci_failed:x",
            scheduledBy: { policy: "ci_failed_to_author", eventId: "workstate:pr.ci_failed:x" },
          }),
          item(later, {
            priority: 50,
            trigger: "human",
            reason: "human: review feedback",
            scheduledBy: null,
          }),
          item(tie, { priority: 50, trigger: "agent", reason: "agent: asked", scheduledBy: null }),
        ],
      },
      {
        handle: "noor",
        name: "Noor Haddad",
        role: "developer",
        runtime: "scripted",
        level: "senior",
        model: null,
        connected: false,
        counts: { queued: 0, running: 1 },
        current: item(busy, {
          startedAt: null,
          runtime: null,
          level: null,
          model: null,
          lastHeartbeat: expect.any(String),
        }),
        queue: [],
      },
      {
        handle: "kofi",
        name: "Kofi Mensah",
        role: "devops",
        runtime: "claude",
        level: "mid",
        model: "sonnet",
        connected: false,
        counts: { queued: 0, running: 0 },
        current: null,
        queue: [],
      },
    ]);
  });

  it("gives every catalog role with its levels next to the people, and none without a catalog", async () => {
    const team = { integrations: { runtime: { adapter: "claude" } }, people: [] } as never;
    const roles = [{ role: "developer", title: "Developer", levels: ["mid", "senior"] }];

    expect(await peopleSnapshot({ team, store, connected: () => [], roles })).toEqual({
      people: [],
      roles,
    });

    expect(await peopleSnapshot({ team, store, connected: () => [] })).toEqual({
      people: [],
      roles: [],
    });
  });
});
