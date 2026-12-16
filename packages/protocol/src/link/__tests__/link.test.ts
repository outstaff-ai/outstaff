import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { decodeLinkMessage, encodeLinkMessage } from "#/link/codec.js";
import { renderLinkReference } from "#/link/docs.js";
import { LINK_MESSAGE_META, LINK_METHOD_META } from "#/link/meta.js";
import { LINK_VERSION, linkMessageSchema, requestSchema } from "#/link/schemas.js";
import type { LinkMessage } from "#/link/types.js";

const TRACE = {
  event: {
    id: "workstate:handed_back:w1:r1",
    source: "office",
    type: "agent.handed_back",
    at: "2026-10-05T09:00:00.000Z",
    subject: {
      ticket: "ACME-1",
      pr: { repo: { host: "github.com", owner: "acme-example", name: "shop" }, number: 9 },
    },
    actor: { kind: "agent", id: "sam" },
    data: { status: "done" },
  },
  urls: {
    ticket: "https://tracker.acme.example/issue/ACME-1",
    pr: "https://github.com/acme-example/shop/pull/9",
  },
  policies: [
    { policy: "review_to_author", matched: false, reason: "listens to pr.comment", proposals: [] },
    {
      policy: "hand_back_blocked",
      matched: false,
      reason: "hand-back status done in [blocked]",
      failed: { hand_back_status: ["blocked"] },
      proposals: [],
    },
    {
      policy: "hand_back_done",
      matched: true,
      reason: "all conditions hold",
      proposals: [
        {
          type: "act",
          as: "sam",
          ops: [{ op: "move", ticket: "ACME-1", to: "review" }],
          note: "Moved to review: I handed the work back as done.",
          reason: "all conditions hold",
        },
        { type: "suppress", person: "sam", kind: "merge", reason: "already merging" },
        { type: "drop", reason: "nothing else" },
        { type: "error", reason: "threw: boom" },
      ],
    },
  ],
  aggregation: [
    { policy: "hand_back_done", proposal: 0, outcome: "kept", decision: 1 },
    {
      policy: "hand_back_done",
      proposal: 1,
      outcome: "kept",
      reason: "no wake of sam to suppress",
    },
    { policy: "hand_back_done", proposal: 2, outcome: "kept", decision: 2 },
    { policy: "hand_back_done", proposal: 3, outcome: "error", reason: "threw: boom" },
  ],
  decisions: [
    {
      type: "wake",
      policy: "approval_to_merge_after_feedback",
      person: "sam",
      kind: "merge",
      instruction: "Merge it.",
      feedback: [{ actor: "ada-admin", from: "human", kind: "comment", body: "ok" }],
      subject: { type: "pr", ref: "acme-example/shop#9" },
      coalesceMs: 60_000,
      itemId: "item-1",
      folded: ["vcs:c-1", "workstate:handed_back:w1:r1"],
    },
    {
      type: "act",
      policy: "hand_back_done",
      as: "sam",
      ops: [{ op: "move", ticket: "ACME-1", to: "review" }],
      note: "Moved to review: I handed the work back as done.",
    },
    { type: "drop", reason: "no policy matched" },
  ],
  results: {
    "workstate:handed_back:w1:r1:hand_back_done": {
      status: "done",
      queuedAt: "2026-10-05T09:00:00.000Z",
      deliveredAt: "2026-10-05T09:00:00.000Z",
      finishedAt: "2026-10-05T09:00:02.000Z",
      results: ["moved ACME-1 to review"],
    },
  },
};

const TOTALS = {
  inputTokens: 10,
  outputTokens: 20,
  cacheReadTokens: 300,
  cacheCreationTokens: 40,
  tokens: 370,
  costUsd: 0.12,
  runs: 1,
};

const ITEM = {
  id: "item-1",
  kind: "merge",
  title: "merge: PR #9",
  subject: { type: "pr", ref: "github.com/acme-example/shop#9" },
  person: "sam",
  status: "active",
  priority: 5,
  trigger: "agent",
  createdAt: "2026-10-05T09:00:00.000Z",
  updatedAt: "2026-10-05T09:01:00.000Z",
  scheduledBy: {
    policy: "approval_to_merge_after_feedback",
    eventId: "workstate:handed_back:w1:r1",
  },
  usage: { totals: TOTALS, models: [{ model: "claude-opus-5-5", totals: TOTALS }] },
  runs: [
    {
      startedAt: "2026-10-05T09:00:30.000Z",
      finishedAt: null,
      outcome: null,
      error: null,
      runtime: "claude",
      model: null,
      usage: null,
    },
    {
      startedAt: "2026-10-05T08:00:30.000Z",
      finishedAt: "2026-10-05T08:10:00.000Z",
      outcome: "done",
      error: null,
      runtime: "claude",
      model: "claude-opus-5-5",
      usage: { totals: TOTALS, models: [{ model: "claude-opus-5-5", totals: TOTALS }] },
    },
  ],
  attached: [],
  chatSessions: [
    {
      id: "item-0",
      person: "sam",
      startedAt: "2026-10-05T07:50:00.000Z",
      finishedAt: "2026-10-05T07:55:00.000Z",
      how: "attached",
    },
  ],
  journal: {
    entries: 1,
    latest: [{ at: "2026-10-05T09:00:00.000Z", author: "office", text: "Merge it." }],
  },
};

describe("the office link messages", () => {
  it("round-trip through the codec: requests, responses and notifications", () => {
    const messages = [
      { type: "welcome", payload: { version: LINK_VERSION, office: { id: "acme", name: "Acme" } } },
      {
        type: "hello",
        payload: { office: { team: "acme", version: "1.2.3" } },
      },
      {
        type: "request",
        payload: {
          id: "r7",
          method: "items",
          params: {
            status: "blocked",
            person: "sam",
            before: "2026-10-05T09:00:00.000Z",
            limit: 10,
          },
        },
      },
      {
        type: "response",
        payload: {
          id: "r7",
          result: {
            items: [
              {
                id: "item-2",
                kind: "assigned",
                title: "assigned: ACME-2",
                subject: { type: "ticket", ref: "ACME-2" },
                person: "sam",
                status: "blocked",
                priority: 50,
                trigger: "human",
                createdAt: "2026-10-05T08:00:00.000Z",
                updatedAt: "2026-10-05T08:30:00.000Z",
                scheduledBy: null,
                usage: { totals: { ...TOTALS, tokens: 0, costUsd: 0, runs: 0 }, models: [] },
              },
            ],
            total: 7,
            nextBefore: "2026-10-05T08:00:00.000Z",
          },
        },
      },
      { type: "request", payload: { id: "r1", method: "people" } },
      {
        type: "request",
        payload: {
          id: "r2",
          method: "events",
          params: {
            before: "2026-10-05T10:00:00.000Z",
            limit: 20,
            person: "sam",
            ticket: "ACME-1",
            pr: "acme-example/shop#9",
            source: "vcs",
          },
        },
      },
      { type: "request", payload: { id: "r3", method: "event", params: { id: "vcs:1" } } },
      { type: "request", payload: { id: "r8", method: "activity", params: { windows: [3600] } } },
      { type: "request", payload: { id: "r10", method: "activity" } },
      {
        type: "response",
        payload: {
          id: "r8",
          result: {
            at: "2026-10-05T10:00:00.000Z",
            windows: [{ seconds: 3600, since: "2026-10-05T09:00:00.000Z", events: 12, items: 2 }],
          },
        },
      },
      { type: "request", payload: { id: "r4", method: "item", params: { id: "item-1" } } },
      {
        type: "response",
        payload: {
          id: "r2",
          result: { events: [TRACE], total: 142, nextBefore: "2026-10-05T09:00:00.000Z" },
        },
      },
      { type: "response", payload: { id: "r4", result: { item: ITEM, traces: [TRACE] } } },
      { type: "request", payload: { id: "r5", method: "usage", params: { since: "2026-10-01" } } },
      {
        type: "request",
        payload: { id: "r6", method: "ticket_usage", params: { ticket: "ACME-1" } },
      },
      {
        type: "response",
        payload: {
          id: "r5",
          result: {
            since: "2026-10-01",
            until: "2026-10-05T10:00:00.000Z",
            byPerson: [{ person: "sam", totals: TOTALS, unattributed: TOTALS }],
            byDay: [{ day: "2026-10-05", totals: TOTALS }],
          },
        },
      },
      {
        type: "response",
        payload: {
          id: "r6",
          result: {
            ticket: "ACME-1",
            own: TOTALS,
            total: TOTALS,
            subTickets: [{ ticket: "ACME-2", total: TOTALS }],
            byPerson: [{ key: "sam", totals: TOTALS }],
            byModel: [{ key: "claude-opus-5-5", totals: TOTALS }],
            byKind: [{ key: "assigned", totals: TOTALS }],
          },
        },
      },
      {
        type: "response",
        payload: { id: "r9", error: { code: "unknown_method", message: "No method nope." } },
      },
      {
        type: "people",
        payload: {
          at: "2026-10-05T10:00:00.000Z",
          people: [
            {
              handle: "sam",
              name: "Sam Duarte",
              role: "developer",
              runtime: "claude",
              level: "senior",
              model: "opus",
              connected: true,
              counts: { queued: 1, running: 0 },
              current: null,
              queue: [
                {
                  id: "item-3",
                  kind: "assigned",
                  title: "assigned: ACME-3",
                  subject: null,
                  priority: 10,
                  trigger: "human",
                  reason: "human: assigned",
                  scheduledBy: null,
                },
              ],
            },
          ],
          roles: [
            { role: "developer", title: "Developer", levels: ["mid", "senior"] },
            { role: "observer", title: "Observer", levels: [] },
          ],
        },
      },
      { type: "trace", payload: { recordedAt: "2026-10-05T09:00:01.000Z", trace: TRACE } },
      {
        type: "item",
        payload: {
          id: "item-1",
          person: "sam",
          kind: "merge",
          title: "merge: ACME-1",
          subject: { type: "ticket", ref: "ACME-1" },
          status: "done",
          updatedAt: "2026-10-05T09:05:00.000Z",
        },
      },
      {
        type: "waiting_on_humans",
        payload: {
          at: "2026-10-05T10:00:00.000Z",
          waits: [
            {
              waitsFor: "merge",
              ticket: {
                key: "ACME-7",
                title: "Checkout",
                status: "review",
                url: "https://t/ACME-7",
              },
              prs: [{ ref: "github.com/acme/app#12", title: "feat: checkout", approved: true }],
              agent: "sam",
              humans: [{ id: "u-dana", name: "Dana" }],
              since: "2026-10-04T09:00:00.000Z",
            },
            {
              waitsFor: "answer",
              ticket: null,
              prs: [],
              agent: null,
              humans: [],
              since: "2026-10-04T10:00:00.000Z",
              question: "https://t/c/1",
            },
          ],
        },
      },
      { type: "request", payload: { id: "w1", method: "waiting_on_humans" } },
      { type: "ping", payload: {} },
      { type: "pong", payload: {} },
    ] as LinkMessage[];

    for (const m of messages) {
      expect(decodeLinkMessage(encodeLinkMessage(m))).toEqual({ ok: true, message: m });
    }
  });

  it("needs each person's configured runtime and level, and the model once the agent ran", () => {
    const person = {
      handle: "sam",
      name: "Sam Duarte",
      role: "developer",
      runtime: "claude",
      level: "mid",
      model: "sonnet",
      connected: false,
      counts: { queued: 0, running: 0 },
      current: null,
      queue: [],
    };

    const frame = (p: Record<string, unknown>) =>
      JSON.stringify({
        type: "people",
        payload: { at: "2026-10-05T10:00:00.000Z", people: [p], roles: [] },
      });

    expect(decodeLinkMessage(frame(person))).toMatchObject({ ok: true });
    expect(decodeLinkMessage(frame({ ...person, model: null }))).toMatchObject({ ok: true });
    const { runtime: _runtime, ...withoutRuntime } = person;
    expect(decodeLinkMessage(frame(withoutRuntime))).toMatchObject({ ok: false });
    const { level: _level, ...withoutLevel } = person;
    expect(decodeLinkMessage(frame(withoutLevel))).toMatchObject({ ok: false });
    const { model: _model, ...withoutModel } = person;
    expect(decodeLinkMessage(frame(withoutModel))).toMatchObject({ ok: false });
  });

  it("gives the level a current run started on, and needs every role's title and levels", () => {
    const current = {
      id: "item-1",
      kind: "assigned",
      title: "assigned: ACME-1",
      subject: { type: "ticket", ref: "ACME-1" },
      startedAt: "2026-10-05T09:00:00.000Z",
      runtime: "claude",
      level: "mid",
      model: "sonnet",
      lastHeartbeat: "2026-10-05T09:59:00.000Z",
    };

    const person = {
      handle: "sam",
      name: "Sam Duarte",
      role: "developer",
      runtime: "claude",
      level: "senior",
      model: "sonnet",
      connected: true,
      counts: { queued: 0, running: 1 },
      current,
      queue: [],
    };

    const frame = (p: Record<string, unknown>, roles: unknown) =>
      JSON.stringify({
        type: "people",
        payload: { at: "2026-10-05T10:00:00.000Z", people: [p], roles },
      });

    const roles = [{ role: "developer", title: "Developer", levels: ["mid", "senior"] }];
    expect(decodeLinkMessage(frame(person, roles))).toMatchObject({ ok: true });
    expect(
      decodeLinkMessage(frame({ ...person, current: { ...current, level: null } }, roles)),
    ).toMatchObject({ ok: true });

    const { level: _level, ...withoutLevel } = current;
    expect(decodeLinkMessage(frame({ ...person, current: withoutLevel }, roles))).toMatchObject({
      ok: false,
    });

    expect(decodeLinkMessage(frame(person, undefined))).toMatchObject({ ok: false });
    expect(
      decodeLinkMessage(frame(person, [{ role: "developer", levels: ["mid"] }])),
    ).toMatchObject({ ok: false });
  });

  it("says what is wrong with a frame, and keeps a request's id so it can be answered", () => {
    expect(decodeLinkMessage("not json")).toEqual({
      ok: false,
      problem: "The frame is not valid JSON.",
    });

    expect(decodeLinkMessage("null")).toMatchObject({ ok: false });
    expect(
      decodeLinkMessage('{"type":"request","payload":{"id":"r1","method":"nope"}}'),
    ).toMatchObject({
      ok: false,
      id: "r1",
    });

    expect(
      decodeLinkMessage(
        '{"type":"request","payload":{"id":"r3","method":"activity","params":{"windows":[0]}}}',
      ),
    ).toMatchObject({ ok: false, id: "r3" });

    const bad = decodeLinkMessage(
      '{"type":"request","payload":{"id":"r2","method":"events","params":{"limit":0}}}',
    );

    expect(bad).toMatchObject({ ok: false, id: "r2", problem: expect.stringContaining("limit") });
  });

  it("reads an `act` request, and refuses an action it does not know or a note that is too long", () => {
    const act = (params: unknown) =>
      decodeLinkMessage(
        JSON.stringify({ type: "request", payload: { id: "a1", method: "act", params } }),
      );

    expect(act({ item: "i1", action: "unblock", by: "dashboard", note: "Go." }).ok).toBe(true);
    expect(act({ item: "i1", action: "review", by: "dashboard" }).ok).toBe(true);
    expect(act({ item: "i1", action: "cancel", by: "dashboard" }).ok).toBe(false);
    expect(act({ item: "i1", action: "review" }).ok).toBe(false);
    expect(act({ item: "i1", action: "review", by: "d", note: "x".repeat(2001) }).ok).toBe(false);
  });

  it("describes every message and method, and the committed reference page is current (run `pnpm --filter @outstaff/protocol run docs:protocol`)", () => {
    expect(Object.keys(LINK_MESSAGE_META).toSorted()).toEqual(
      linkMessageSchema.options.map((o) => o.shape.type.value).toSorted(),
    );

    expect(Object.keys(LINK_METHOD_META).toSorted()).toEqual(
      requestSchema.options.map((o) => o.shape.method.value).toSorted(),
    );

    const committed = readFileSync(
      new URL("../../../../../docs/src/content/docs/reference/office-link.md", import.meta.url),
      "utf8",
    );

    expect(committed).toBe(renderLinkReference());
  });
});
