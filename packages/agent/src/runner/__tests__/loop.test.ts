import {
  buildPolicy,
  silentLogger,
  type Layout,
  type Logger,
  type Policy,
  type RunRequest,
  type Runtime,
  type RuntimeEvent,
  type ToolKind,
  type TeamConfig,
  type Tracker,
  type Vcs,
} from "@outstaff/core";
import { createFakeRuntime, createFakeTracker, type FakeVcs } from "@outstaff/core/fakes";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Message } from "@outstaff/protocol";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ACKNOWLEDGE_TIMEOUT_MS } from "#/runner/reactions.js";
import {
  createOfficeConnection,
  type Offer,
  type OfficeConnection,
} from "#/office-client/index.js";
import { FakeSocket, createManualClock } from "#/office-client/__tests__/testing.js";
import type { ManualClientClock } from "#/office-client/types.js";
import { fakeEnv } from "@outstaff/testing.agent";
import type { ClonedRepo, RoundMarker, Workspaces } from "#/repos/index.js";
import { JOURNAL_PROMPT } from "#/runner/journal.js";
import { NOTHING_TO_REVIEW } from "#/runner/work-review.js";
import type { NotesReader } from "#/notes/types.js";
import type { ChatRelay } from "#/runner/chat.types.js";
import { createWorkLoop } from "#/runner/loop.js";
import { linksIn } from "#/runner/links.js";
import type { WorkLoop } from "#/runner/loop.types.js";
import { createUsageReporter } from "#/runner/usage.js";
import type { UsageReporter } from "#/runner/types.js";

interface OfferExtras {
  sessionId?: string;
  journal?: boolean;
  origin?: boolean;
  files?: Record<string, unknown>[];
  kind?: string;
  trigger?: string;
  ticketStatus?: string;
  assignedToYou?: true;
  ticket?: string;
  feedback?: Record<string, unknown>[];

  /** The pull requests of the item; by default one open for review, so a done hand-back has something to review. */
  prs?: Record<string, unknown>[];
}

type Reply = [type: string, payload?: unknown];

const filedReply = {
  item: { id: "w9", title: "Filed", status: "queued" },
  work: [],
};

// The chat sessions of these tests are the items called c*; the others are rounds on SHOP-1, the offers' ticket.
const listedItems = (id: string | undefined) => {
  if (!id) {
    return [];
  }

  return id.startsWith("c")
    ? [{ id, title: "Chat", status: "active", kind: "chat", current: true }]
    : [
        {
          id,
          title: `Fix ${id}`,
          status: "active",
          kind: "ticket",
          ticketKey: "SHOP-1",
          current: true,
        },
      ];
};

/** What the office answers each request with; anything else is acknowledged. */
const officeReplies: Partial<{
  [T in Message["type"]]: (m: Extract<Message, { type: T }>) => Reply;
}> = {
  ask: (m) => ["ask_result", { id: "q1", to: m.payload.to, status: "pending" }],
  work_list: (m) => ["work_list_result", { items: listedItems(m.payload.workItemId) }],
  work_link: () => ["work_link_result", filedReply],
  work_queue: () => ["work_queue_result", filedReply],
  work_attach: () => [
    "work_attach_result",
    { ...filedReply, attached: { ticket: { type: "ticket", ref: "SHOP-1" } } },
  ],
};

const chatOrigin = (files: Record<string, unknown>[] | undefined) => ({
  channel: "D1",
  thread: "t1",
  requester: { id: "U0REQ0001", name: "Dana" },
  direct: true,
  participant: true,
  ...(files ? { files } : {}),
});

const OPEN_PR = { type: "pr", ref: "acme/app#1", title: "Checkout", state: "open", draft: false };

/** What the offer says of the item's ticket: its status, and whether it is assigned to the agent. */
const ticketFields = ({ ticketStatus, assignedToYou }: OfferExtras) => ({
  ...(ticketStatus ? { ticketStatus } : {}),
  ...(assignedToYou ? { assignedToYou } : {}),
});

const offeredItem = (id: string, extra: OfferExtras) => ({
  id,
  kind: extra.kind ?? (extra.origin ? "chat" : "ticket"),
  ...(extra.feedback ? { subject: { type: "pr", ref: "git.acme.example/acme/app#1" } } : {}),
  ...(extra.ticket ? { subject: { type: "ticket", ref: extra.ticket } } : {}),
  title: `Fix ${id}`,
  priority: 1,
  trigger: extra.trigger ?? "human",
  ...ticketFields(extra),
  ...(extra.origin ? { origin: chatOrigin(extra.files) } : {}),
});

const offerContext = (extra: OfferExtras) => ({
  journal: extra.journal ? [{ at: "2030-01-01T00:00:00Z", author: "sam", text: "Plan: a" }] : [],
  subjects: [
    {
      type: "ticket",
      ref: "SHOP-1",
      title: "Checkout",
      url: "https://t.acme.example/SHOP-1",
    },
    ...(extra.prs ?? [OPEN_PR]),
  ],
  links: [],
  ...(extra.feedback ? { feedback: extra.feedback } : {}),
});

/** An office that acknowledges everything and says a question is still open. */
class OfficeSocket extends FakeSocket {
  failJournal = false;

  /** Requests of these types are left unanswered, as by a busy office or a dropped connection. */
  readonly hold = new Set<string>();

  override send(data: string) {
    super.send(data);
    const m = this.last();
    if (m.type === "hello" || this.hold.has(m.type)) {
      return;
    }

    queueMicrotask(() => this.answer(m));
  }

  private answer(m: Message) {
    if (m.type === "journal" && this.failJournal) {
      this.reply(m, "error", { code: "invalid", message: "No journal today." });
      return;
    }

    const reply = officeReplies[m.type] as ((m: Message) => Reply) | undefined;
    const [type, payload] = reply ? reply(m) : ["ack"];
    this.reply(m, type, payload);
  }

  offerWith(id: string, extra: OfferExtras = {}) {
    this.receive({
      id: `offer-${id}`,
      type: "offer",
      payload: {
        workItem: offeredItem(id, extra),
        context: offerContext(extra),
        ...(extra.sessionId ? { sessionId: extra.sessionId } : {}),
      },
    });
  }
}

const tick = () => new Promise((resolve) => setImmediate(resolve));
async function until(cond: () => boolean) {
  for (let i = 0; i < 200 && !cond(); i++) {
    await tick();
  }

  if (!cond()) {
    throw new Error("condition not reached");
  }
}

/** A runtime that runs until released or aborted, like a long session. */
function blockingRuntime() {
  const requests: RunRequest[] = [];
  let release: (() => void) | undefined;
  const runtime: Runtime = {
    async *run(req) {
      requests.push(req);
      yield { type: "started", sessionId: "sess-1" } satisfies RuntimeEvent;
      if (req.prompt === JOURNAL_PROMPT) {
        yield { type: "finished", ok: true, text: "" } satisfies RuntimeEvent;
        return;
      }

      yield { type: "text", text: "Working on it" } satisfies RuntimeEvent;
      await new Promise<void>((resolve) => {
        release = resolve;
        req.signal?.addEventListener("abort", () => resolve());
      });

      yield req.signal?.aborted
        ? { type: "finished", ok: false, text: "Working on it", interrupted: true }
        : { type: "finished", ok: true, text: "Done." };
    },
  };

  return { runtime, requests, release: () => release?.() };
}

describe("work loop", () => {
  let clock: ManualClientClock;
  let socket: OfficeSocket;
  let conn: OfficeConnection;
  let loop: WorkLoop;
  let running: Promise<void>;
  let fake: ReturnType<typeof fakeEnv>;

  const sentOf = (type: string) => socket.sentOf(type) as Message[];
  const types = () => socket.sent.map((m) => m.type).filter((t) => t !== "hello");

  async function connect(resume: string[] = []) {
    conn = createOfficeConnection({
      url: "ws://office.test/agent",
      person: "sam",
      token: "t",
      agentVersion: "test",
      clock,
      socket: () => socket,
    });

    conn.start();
    socket.open();
    socket.welcome({ resume });
    await conn.whenConnected();
  }

  function start(
    runtime: Runtime,
    extra: {
      progressEveryMs?: number;
      workspaces?: Workspaces;
      usage?: UsageReporter;
      profile?: { changed(): void };
      chat?: Pick<ChatRelay, "context" | "report" | "acknowledge" | "attachments">;
      vcs?: Vcs;
      log?: Logger;
      chatSession?: { policy: Policy; builtinTools: ToolKind[] };
      policies?: TeamConfig["policies"];
      layout?: Layout;
      tracker?: Tracker;
      repos?: ClonedRepo[];
      notes?: NotesReader;
      rounds?: RoundMarker;
    } = {},
  ) {
    fake = fakeEnv();
    const { env, vcs } = fake;
    const { vcs: ownVcs, layout: ownLayout, tracker: ownTracker, ...rest } = extra;
    const policy = buildPolicy({
      profile: "readonly",
      person: env.team.people[0]!,
      team: env.team,
      layout: {
        home: "/home/sam",
        workDir: "/home/sam/work",
        reposDir: "/home/sam/repos",
        worktreesDir: "/home/sam/worktrees",
        scratchDir: "/home/sam/scratch",
        memoryDir: "/home/sam/memory",
        secretsDir: "/run/secrets",
      },
    });

    loop = createWorkLoop({
      office: conn,
      runtime,
      runtimeName: "claude",
      env: {
        ...env,
        vcs: ownVcs ?? vcs,
        office: conn,
        ...(ownLayout ? { layout: ownLayout } : {}),
        ...(ownTracker ? { tracker: ownTracker } : {}),
      },
      systemPrompt: "IDENTITY",
      policy,
      builtinTools: ["read", "ost"],
      workdir: "/home/sam/work",
      addDirs: ["/home/sam/repos"],
      level: "mid",
      model: "sonnet",
      now: () => clock.now().getTime(),
      ...rest,
    });

    running = loop.run();
    return policy;
  }

  beforeEach(() => {
    clock = createManualClock();
    socket = new OfficeSocket();
  });

  describe("a ticket the agent moved to blocked", () => {
    const hand = async (
      moves: ("blocked" | "review")[],
      text = "Could not continue.",
      chat?: Pick<ChatRelay, "context" | "report" | "acknowledge" | "attachments">,
      { message, ticket }: { message?: string; ticket?: string } = {},
    ) => {
      await connect();
      const runtime: Runtime = {
        async *run(req) {
          const move = req.tools.find((t) => t.name === "ticket_move")!;
          for (const to of moves) {
            await move.handler({ key: "SHOP-1", to }, { workItemId: "w1" });
          }

          if (message) {
            const handBack = req.tools.find((t) => t.name === "handback")!;
            await handBack.handler({ status: "blocked", message }, { workItemId: "w1" });
          }

          yield { type: "finished", ok: true, text };
        },
      };

      const logs: string[] = [];
      start(runtime, {
        log: { debug() {}, info() {}, error() {}, warn: (m: string) => void logs.push(m) },
        ...(chat ? { chat } : {}),
      });

      await fake.tracker.createIssue({ title: "Checkout", body: "", status: "active", labels: [] });
      socket.offerWith("w1", ticket ? { ticket } : {});
      await until(() => sentOf("handback").length === 1);
      return { status: (sentOf("handback")[0]!.payload as { status: string }).status, logs };
    };

    it("is handed back as blocked, and the correction is logged", async () => {
      const { status, logs } = await hand(["blocked"]);
      expect(status).toBe("blocked");
      expect(logs.join("\n")).toContain("handing back as blocked");
    });

    it("is handed back as done when the agent moved it on afterwards", async () => {
      expect((await hand(["blocked", "review"])).status).toBe("done");
    });

    it("is done when the agent moved no ticket", async () => {
      expect((await hand([])).status).toBe("done");
    });

    it("is reported to the requester by the runner, after the hand-back and not through the model", async () => {
      const { chat, reports } = relay();
      await hand(["blocked"], "Need the staging key from ops.", chat);
      await until(() => reports.length === 1);
      expect(reports[0]).toMatchObject({
        kind: "blocked",
        item: "w1",
        text: "Need the staging key from ops.",
      });
    });

    it("is reported in the agent's message for the human when it gave one, with no prefix", async () => {
      const { chat, reports } = relay();
      const message =
        "SHOP-1 needs one of these from you: the staging key, or a go-ahead to mock it.";

      await hand(["blocked"], "Stopped at the deploy step.", chat, { message });
      await until(() => reports.length === 1);
      expect(reports[0]).toMatchObject({ kind: "blocked", text: message });
    });

    it("says the ticket is blocked when the agent left no words", async () => {
      const { chat, reports } = relay();
      await hand(["blocked"], "", chat, { ticket: "SHOP-1" });
      await until(() => reports.length === 1);
      expect(reports[0]).toMatchObject({ kind: "blocked", text: "SHOP-1 is blocked." });
    });

    it("is not reported when it was handed back as done", async () => {
      const { chat, reports } = relay();
      await hand(["blocked", "review"], "Done.", chat);
      await until(() => reports.length === 1);
      expect(reports.map((r) => r.kind)).toEqual(["result"]);
    });
  });

  describe("a retry of a ticket that was blocked", () => {
    const retry = async (
      text: string,
      move?: "active" | "review",
      from: "blocked" | "active" = "blocked",
      kind?: string,
    ) => {
      await connect();
      const runtime: Runtime = {
        async *run(req) {
          if (move) {
            const tool = req.tools.find((t) => t.name === "ticket_move")!;
            await tool.handler({ key: "SHOP-1", to: move }, { workItemId: "w1" });
          }

          yield { type: "finished", ok: true, text };
        },
      };

      const logs: string[] = [];
      start(runtime, {
        log: { debug() {}, info() {}, error() {}, warn: (m: string) => void logs.push(m) },
      });

      await fake.tracker.createIssue({ title: "Checkout", body: "", status: from, labels: [] });
      socket.offerWith("w1", kind ? { kind } : {});
      await until(() => sentOf("handback").length === 1);
      return { status: (sentOf("handback")[0]!.payload as { status: string }).status, logs };
    };

    it("that moved nothing is handed back as blocked whatever the message says", async () => {
      const { status, logs } = await retry("Looked at it again.");
      expect(status).toBe("blocked");
      expect(logs.join("\n")).toContain("left its blocked ticket blocked");
    });

    it("is done when the agent moved the ticket on", async () => {
      expect((await retry("Still blocked on nothing now.", "active")).status).toBe("done");
    });

    it("is done when the ticket is not blocked", async () => {
      expect((await retry("Still blocked on review.", undefined, "active")).status).toBe("done");
    });

    it("stays silent when said so in a comment's round on it, after the one refusal: the ticket stays blocked with whom it is", async () => {
      await connect();
      const refusals: string[] = [];
      const runtime: Runtime = {
        async *run(req) {
          const tool = req.tools.find((t) => t.name === "handback")!;
          const silent = () => tool.handler({ status: "silent" }, { workItemId: "w1" });
          await silent().catch((e: unknown) => void refusals.push(String(e)));
          await silent();
          yield { type: "finished", ok: true, text: "Nothing for me." };
        },
      };

      start(runtime);
      await fake.tracker.createIssue({
        title: "Checkout",
        body: "",
        status: "blocked",
        labels: [],
      });

      socket.offerWith("w1", { kind: "ticket_comment", ticketStatus: "blocked", ticket: "SHOP-1" });
      await until(() => sentOf("handback").length === 1);
      expect(refusals).toEqual([expect.stringContaining("SHOP-1 is still blocked")]);
      expect((sentOf("handback")[0]!.payload as { status: string }).status).toBe("silent");
    });

    it("is done for a PM's round to unblock it, which leaves the ticket blocked for its agent", async () => {
      const unblocked = "Answered on the ticket and gave it back to sam.";
      expect((await retry(unblocked, undefined, "blocked", "unblock")).status).toBe("done");
    });
  });

  it("starts each round with the agent's notes, read for that item", async () => {
    await connect();
    const runtime = createFakeRuntime();
    const read: string[] = [];
    const notes: NotesReader = async (id) => {
      read.push(id);
      return { store: "volume", notes: [{ id: "3f9a2c1b", text: "Ask first." }] };
    };

    start(runtime, { notes });
    socket.offerWith("w1", { journal: true });
    await until(() => sentOf("handback").length === 1);
    expect(read).toEqual(["w1"]);
    expect(runtime.requests[0]!.prompt).toContain("- [3f9a2c1b] Ask first.");
    await loop.stop();
  });

  it("asks once for what a trusted human and a teammate taught, and hands back what the round kept", async () => {
    await connect();
    const home = mkdtempSync(join(tmpdir(), "ost-lesson-"));
    const refusals: string[] = [];
    const runtime: Runtime = {
      async *run(req) {
        const tool = (name: string) => req.tools.find((t) => t.name === name)!;
        const at = { workItemId: "w1" };
        await tool("handback")
          .handler({ status: "done" }, at)
          .catch((e: unknown) => refusals.push(String(e)));

        await tool("note_add").handler(
          {
            text: "The platform is the human's: say what the dashboard needs, never ask for access.",
          },
          at,
        );

        await tool("handback").handler({ status: "done" }, at);
        yield { type: "finished", ok: true, text: "Addressed the review." };
      },
    };

    start(runtime, {
      layout: {
        home,
        workDir: join(home, "work"),
        reposDir: join(home, "repos"),
        worktreesDir: join(home, "worktrees"),
        scratchDir: join(home, "scratch"),
        memoryDir: join(home, "memory"),
        secretsDir: join(home, "secrets"),
      },
    });

    socket.offerWith("w1", {
      kind: "review_feedback",
      feedback: [
        { actor: "mira", from: "agent", kind: "comment", body: "Agreed." },
        { actor: "ada-admin", from: "human", kind: "review", body: "You won't get access." },
      ],
    });

    await until(() => sentOf("handback").length === 1);
    expect(refusals).toHaveLength(1);
    expect(refusals[0]).toContain("no note changed in this round");
    expect(refusals[0]).toContain("ada-admin (trusted)");
    expect(refusals[0]).toContain("your teammate mira");
    expect(sentOf("handback")[0]?.payload).toMatchObject({
      status: "done",
      lesson: { from: ["ada-admin"], teammates: ["mira"], refused: true, kept: "noted" },
    });

    await loop.stop();
  });

  it("asks the agent for a lesson after a review of a teammate's pull request it ran", async () => {
    await connect();
    const refusals: string[] = [];
    const runtime: Runtime = {
      async *run(req) {
        const handBack = req.tools.find((t) => t.name === "handback")!;
        const at = { workItemId: "w1" };
        await handBack.handler({ status: "done" }, at).catch((e) => refusals.push(String(e)));
        await handBack.handler({ status: "done", nothingToKeep: true }, at);
        yield { type: "finished", ok: true, text: "Reviewed the pull request." };
      },
    };

    start(runtime);
    socket.offerWith("w1", { kind: "review" });
    await until(() => sentOf("handback").length === 1);
    expect(refusals.join("\n")).toContain("You reviewed a teammate's pull request");
    expect(sentOf("handback")[0]?.payload).toMatchObject({
      lesson: { from: [], reviewed: true, refused: true, kept: "nothing" },
    });

    await loop.stop();
  });

  it("hands back the message for the human the agent gave with ost handback, the last one stated", async () => {
    await connect();
    const runtime: Runtime = {
      async *run(req) {
        const handBack = req.tools.find((t) => t.name === "handback")!;
        await handBack.handler(
          { status: "done", message: "An earlier word." },
          { workItemId: "w1" },
        );

        await handBack.handler(
          { status: "blocked", message: "Need the staging key from you to finish the deploy." },
          { workItemId: "w1" },
        );

        yield { type: "finished", ok: true, text: "I handed the item back as blocked." };
      },
    };

    start(runtime);
    socket.offerWith("w1");
    await until(() => sentOf("handback").length === 1);
    expect(sentOf("handback")[0]?.payload).toMatchObject({
      status: "blocked",
      summary: "I handed the item back as blocked.",
      message: "Need the staging key from you to finish the deploy.",
    });

    await loop.stop();
  });

  it("hands back the step the agent takes once its pull request merges, with a done hand-back", async () => {
    await connect();
    const runtime: Runtime = {
      async *run(req) {
        const handBack = req.tools.find((t) => t.name === "handback")!;
        await handBack.handler(
          { status: "done", message: "First of two.", afterMerge: "Open the second one." },
          { workItemId: "w1" },
        );

        yield { type: "finished", ok: true, text: "Opened the first pull request." };
      },
    };

    start(runtime);
    socket.offerWith("w1");
    await until(() => sentOf("handback").length === 1);
    expect(sentOf("handback")[0]?.payload).toMatchObject({
      status: "done",
      message: "First of two.",
      afterMerge: "Open the second one.",
    });

    await loop.stop();
  });

  it("accepts an offer, runs it and hands back with the summary and links", async () => {
    await connect();
    const runtime = createFakeRuntime();
    runtime.enqueue([
      { type: "text", text: "Opened the pull request." },
      { type: "finish", text: "Fixed. See https://git.acme.example/shop/pull/7." },
    ]);

    const policy = start(runtime);
    socket.offerWith("w1", { journal: true });
    await until(() => sentOf("handback").length === 1);

    expect(types()).toEqual(["accept", "session", "progress", "journal", "handback"]);
    expect(sentOf("accept")[0]?.payload).toEqual({
      workItemId: "w1",
      runtime: "claude",
      level: "mid",
      model: "sonnet",
    });

    expect(sentOf("session")[0]?.payload).toEqual({
      workItemId: "w1",
      sessionId: "fake-session-1",
    });

    expect(sentOf("handback")[0]?.payload).toEqual({
      workItemId: "w1",
      summary: "Fixed. See https://git.acme.example/shop/pull/7.",
      links: [{ url: "https://git.acme.example/shop/pull/7" }],
      status: "done",
      toReview: ["pull request acme/app#1 is open for review"],
    });

    const req = runtime.requests[0]!;
    expect(req.sessionId).toBeUndefined();
    expect(req.workItemId).toBe("w1");
    expect(req.systemPrompt).toBe("IDENTITY");
    expect(req.policy).toBe(policy);
    expect(req.workdir).toBe("/home/sam/work");
    expect(req.builtinTools).toEqual(["read", "ost"]);
    expect(req.model).toBe("sonnet");
    expect(req.prompt).toContain("Work item w1 (ticket): Fix w1");
    expect(req.prompt).toContain("ticket SHOP-1 Checkout (https://t.acme.example/SHOP-1)");
    expect(req.prompt).toContain("sam: Plan: a");

    await loop.stop();
    await conn.stop();
    await running;
  });

  it("hands back the round's usage per session, the journal question's included", async () => {
    await connect();
    const runtime = createFakeRuntime();
    const used = (n: number, costUsd?: number) => ({
      "claude-opus-5-5": {
        inputTokens: n,
        outputTokens: n,
        cacheReadTokens: n,
        cacheCreationTokens: n,
        ...(costUsd === undefined ? {} : { costUsd }),
      },
    });

    runtime.enqueue([{ type: "finish", text: "Done.", usage: used(10, 0.1) }]);
    runtime.enqueue([{ type: "finish", text: "Journal.", usage: used(12) }]);
    start(runtime);
    socket.offerWith("w1");
    await until(() => sentOf("handback").length === 1);
    const handedBack = sentOf("handback")[0]!.payload as { usage: unknown };
    expect(handedBack.usage).toEqual([{ session: "fake-session-1", models: used(12) }]);

    await loop.stop();
    await conn.stop();
    await running;
  });

  it("reports the usage of a round that failed", async () => {
    await connect();
    const runtime = createFakeRuntime();
    runtime.enqueue([
      {
        type: "finish",
        ok: false,
        error: "boom",
        usage: {
          m: {
            inputTokens: 1,
            outputTokens: 0,
            cacheReadTokens: 0,
            cacheCreationTokens: 0,
            costUsd: 0.5,
          },
        },
      },
    ]);

    start(runtime);
    socket.offerWith("w1");
    await until(() => sentOf("fail").length === 1);
    expect(sentOf("fail")[0]?.payload).toEqual({
      workItemId: "w1",
      reason: "boom",
      usage: [
        {
          session: "fake-session-1",
          models: {
            m: {
              inputTokens: 1,
              outputTokens: 0,
              cacheReadTokens: 0,
              cacheCreationTokens: 0,
              costUsd: 0.5,
            },
          },
        },
      ],
    });

    await loop.stop();
    await conn.stop();
    await running;
  });

  it("tells the chat profile when an item is offered, accepted and handed back", async () => {
    await connect();
    const runtime = createFakeRuntime();
    runtime.enqueue([{ type: "finish", text: "Done." }]);
    const order: string[] = [];
    const profile = { changed: () => order.push(types().at(-1) ?? "start") };

    start(runtime, { profile });
    socket.offerWith("w1");
    await until(() => sentOf("handback").length === 1);
    await until(() => order.length >= 3);

    // At the offer, after accepting it, and once the hand-back is through.
    expect(order[0]).toBeDefined();
    expect(order).toContain("accept");
    expect(order.at(-1)).toBe("handback");

    await loop.stop();
    await conn.stop();
    await running;
  });

  it("forwards runtime usage events to the office, throttled, and the held one when the item ends", async () => {
    await connect();
    const runtime = createFakeRuntime();
    const w = (utilization: number) => ({
      name: "five_hour",
      utilization,
      resetsAt: "2030-01-01T05:00:00Z",
    });

    runtime.enqueue([
      { type: "usage", windows: [w(0.1)] },
      { type: "usage", windows: [w(0.2)] },
      { type: "usage", windows: [w(0.3)] },
      { type: "usage", windows: [w(0.9)] },
      { type: "usage", windows: [w(0.92)] },
      { type: "finish", text: "Done." },
    ]);

    const reporter = createUsageReporter({
      send: (windows) => conn.usage(windows),
      clock,
    });

    start(runtime, { usage: reporter });
    socket.offerWith("w1");
    await until(() => sentOf("handback").length === 1);

    // 0.1 goes out; 0.2 and 0.3 are held; 0.9 crosses the defer threshold and goes at once; 0.92 is held and
    // sent when the item ends.
    expect(
      sentOf("usage").map(
        (m) => (m.payload as { windows: { utilization: number }[] }).windows[0]!.utilization,
      ),
    ).toEqual([0.1, 0.9, 0.92]);

    await loop.stop();
    await conn.stop();
    await running;
  });

  it("works in the item's worktree and removes it only when the item is done", async () => {
    await connect();
    const released: string[] = [];
    const workspaces: Workspaces = {
      async prepare(o) {
        return {
          repo: "shop",
          worktree: `/home/sam/worktrees/shop/${o.workItem.id}`,
          branch: `ticket/${o.workItem.id}`,
          scratch: `/home/sam/scratch/${o.workItem.id}`,
          conventionFiles: [],
        };
      },
      held: () => [],
      refresh: async () => [],
      add: async () => {
        throw new Error("no worktree is added here");
      },
      worktrees: () => [],
      releaseIdle: async () => ({ outcome: "in_use" }),
      async release(id) {
        released.push(id);
      },
    };

    const asks: Runtime = {
      async *run(req) {
        if (req.workItemId === "w2") {
          await req.tools
            .find((t) => t.name === "ask")!
            .handler({ to: "mira", question: "Which queue?" }, { workItemId: "w2" });
        }

        yield { type: "finished", ok: true, text: "ok" };
      },
    };

    const requests: RunRequest[] = [];
    const runtime: Runtime = {
      run(req) {
        requests.push(req);
        return asks.run(req);
      },
    };

    start(runtime, { workspaces });
    socket.offerWith("w1");
    await until(() => sentOf("handback").length === 1);
    socket.offerWith("w2");
    await until(() => sentOf("handback").length === 2);

    expect(requests[0]?.workdir).toBe("/home/sam/work");
    expect(requests[0]?.addDirs).toEqual([
      "/home/sam/repos",
      "/home/sam/worktrees/shop/w1",
      "/home/sam/scratch/w1",
    ]);

    expect(requests[0]?.prompt).toContain(
      "worktree for this item is /home/sam/worktrees/shop/w1 (repository shop, branch ticket/w1)",
    );

    expect(sentOf("handback").map((m) => (m.payload as { status: string }).status)).toEqual([
      "done",
      "waiting",
    ]);

    // w2 is waiting for an answer, so its worktree stays for the next round.
    expect(released).toEqual(["w1"]);
    await loop.stop();
    await conn.stop();
  });

  it("appends a journal entry from the same session before every hand-back", async () => {
    await connect();
    const runtime = createFakeRuntime();
    runtime.enqueue([{ type: "finish", text: "Fixed. https://git.acme.example/shop/pull/7" }]);
    runtime.enqueue([
      {
        type: "finish",
        text: "Done: fixed it\nDecisions: kept the old API\nOpen: none\nLinks: https://git.acme.example/shop/pull/7",
      },
    ]);

    start(runtime);
    socket.offerWith("w1", { sessionId: "stored-1" });
    await until(() => sentOf("handback").length === 1);

    const order = types();
    expect(order.indexOf("journal")).toBeLessThan(order.indexOf("handback"));
    expect(sentOf("journal")[0]?.payload).toEqual({
      workItemId: "w1",
      text: "Done: fixed it\nDecisions: kept the old API\nOpen: none\nLinks: https://git.acme.example/shop/pull/7",
    });

    const [, ask] = runtime.requests;
    expect(ask?.prompt).toBe(JOURNAL_PROMPT);
    expect(ask?.sessionId).toBe("stored-1");
    expect(ask?.tools).toEqual([]);
    expect(ask?.builtinTools).toEqual([]);
    await loop.stop();
    await conn.stop();
  });

  it("falls back to the final message when the journal answer is not in the format", async () => {
    await connect();
    const runtime = createFakeRuntime();
    runtime.enqueue([{ type: "finish", text: "Fixed. https://git.acme.example/shop/pull/7" }]);
    runtime.enqueue([{ type: "finish", text: "Sure, I did a lot." }]);
    start(runtime);
    socket.offerWith("w1");
    await until(() => sentOf("handback").length === 1);

    const text = (sentOf("journal")[0]!.payload as { text: string }).text;
    expect(text).toContain("Done: Fixed. https://git.acme.example/shop/pull/7");
    expect(text).toContain("Links: https://git.acme.example/shop/pull/7");
    await loop.stop();
    await conn.stop();
  });

  it("still hands back when the journal cannot be stored", async () => {
    await connect();
    socket.failJournal = true;
    start(createFakeRuntime());
    socket.offerWith("w1");
    await until(() => sentOf("handback").length === 1);
    expect(sentOf("journal")).toHaveLength(1);
    expect(sentOf("fail")).toHaveLength(0);
    await loop.stop();
    await conn.stop();
  });

  it("starts a new session from the journal when the stored one is lost, and says so", async () => {
    await connect();
    const runtime = createFakeRuntime();
    runtime.enqueue([
      { type: "finish", ok: false, error: "No conversation found", sessionLost: true },
    ]);

    runtime.enqueue([{ type: "finish", text: "Carried on from the journal." }]);
    start(runtime);
    socket.offerWith("w1", { sessionId: "gone-1", journal: true });
    await until(() => sentOf("handback").length === 1);

    const [lost, fresh] = runtime.requests;
    expect(lost?.sessionId).toBe("gone-1");
    expect(fresh?.sessionId).toBeUndefined();
    expect(fresh?.prompt).toContain("could not be resumed");
    expect(fresh?.prompt).toContain("sam: Plan: a");
    expect(fresh?.prompt).toContain("ticket SHOP-1 Checkout");

    const journals = sentOf("journal").map((m) => (m.payload as { text: string }).text);
    expect(journals[0]).toContain("Session restarted from journal");
    expect(sentOf("fail")).toHaveLength(0);
    expect(sentOf("handback")[0]?.payload).toMatchObject({
      summary: "Carried on from the journal.",
      status: "done",
    });

    // The new session replaces the lost one in the office.
    expect(sentOf("session")[0]?.payload).toEqual({
      workItemId: "w1",
      sessionId: "fake-session-1",
    });

    await loop.stop();
    await conn.stop();
  });

  it("fails the item, not restarts, when a fresh run reports a lost session", async () => {
    await connect();
    const runtime = createFakeRuntime();
    runtime.enqueue([{ type: "finish", ok: false, error: "boom", sessionLost: true }]);
    start(runtime);
    socket.offerWith("w1");
    await until(() => sentOf("fail").length === 1);
    expect(runtime.requests).toHaveLength(1);
    await loop.stop();
    await conn.stop();
  });

  it("exposes the verbs as tools, including ask and answer", async () => {
    await connect();
    const runtime = createFakeRuntime();
    start(runtime);
    socket.offerWith("w1");
    await until(() => sentOf("handback").length === 1);

    const names = runtime.requests[0]!.tools.map((t) => t.name);
    expect(names).toEqual(expect.arrayContaining(["ask", "question_answer", "ticket_show", "me"]));
    await loop.stop();
    await conn.stop();
  });

  it("resumes the stored session and does not store it again", async () => {
    await connect();
    const runtime = createFakeRuntime();
    start(runtime);
    socket.offerWith("w1", { sessionId: "stored-1" });
    await until(() => sentOf("handback").length === 1);

    expect(runtime.requests[0]?.sessionId).toBe("stored-1");
    expect(runtime.requests[0]?.prompt).toContain("continues your earlier session");
    expect(sentOf("session")).toHaveLength(0);
    await loop.stop();
    await conn.stop();
  });

  it("keeps heartbeats going with the item while the runtime works", async () => {
    await connect();
    const { runtime, release } = blockingRuntime();
    start(runtime);
    socket.offerWith("w1");
    await until(() => sentOf("progress").length === 1);

    clock.advance(1000);
    await tick();
    expect(sentOf("heartbeat").at(-1)?.payload).toEqual({ workItemId: "w1" });
    release();
    await until(() => sentOf("handback").length === 1);
    await loop.stop();
    await conn.stop();
  });

  it("throttles progress from text events", async () => {
    await connect();
    const runtime = createFakeRuntime();
    runtime.enqueue([
      { type: "text", text: "one" },
      { type: "text", text: "two" },
      { type: "text", text: "three" },
    ]);

    start(runtime, { progressEveryMs: 60_000 });
    socket.offerWith("w1");
    await until(() => sentOf("handback").length === 1);
    expect(sentOf("progress").map((m) => (m.payload as { text: string }).text)).toEqual(["one"]);
    await loop.stop();
    await conn.stop();
  });

  it("fails the item with the reason when the run fails", async () => {
    await connect();
    const runtime = createFakeRuntime();
    runtime.enqueue([{ type: "finish", ok: false, error: "rate limited" }]);
    start(runtime);
    socket.offerWith("w1");
    await until(() => sentOf("fail").length === 1);

    expect(sentOf("fail")[0]?.payload).toEqual({ workItemId: "w1", reason: "rate limited" });
    expect(sentOf("handback")).toHaveLength(0);
    await loop.stop();
    await conn.stop();
  });

  it("fails the item when the runtime throws, and carries on with the next offer", async () => {
    await connect();
    let calls = 0;
    const runtime: Runtime = {
      // eslint-disable-next-line require-yield
      async *run() {
        calls += 1;
        if (calls === 1) {
          throw new Error("boom");
        }

        yield { type: "finished", ok: true, text: "fine" };
      },
    };

    start(runtime);
    socket.offerWith("w1");
    await until(() => sentOf("fail").length === 1);
    socket.offerWith("w2");
    await until(() => sentOf("handback").length === 1);
    expect(sentOf("fail")[0]?.payload).toEqual({ workItemId: "w1", reason: "boom" });
    expect(sentOf("handback")[0]?.payload).toMatchObject({ workItemId: "w2" });
    await loop.stop();
    await conn.stop();
  });

  it("interrupts the runtime on stop and hands the item back as interrupted", async () => {
    await connect();
    const { runtime, requests } = blockingRuntime();
    start(runtime);
    socket.offerWith("w1");
    await until(() => sentOf("progress").length === 1);

    await loop.stop();
    expect(requests[0]?.signal?.aborted).toBe(true);
    expect(sentOf("handback")[0]?.payload).toMatchObject({
      workItemId: "w1",
      status: "interrupted",
      summary: expect.stringContaining("Last message: Working on it"),
    });

    expect(sentOf("fail")).toHaveLength(0);
    await conn.stop();
    await running;
  });

  it("reports the model the runtime started with", async () => {
    await connect();
    const runtime: Runtime = {
      async *run() {
        yield { type: "started", sessionId: "s", model: "claude-opus-4-1" };
        yield { type: "finished", ok: true, text: "Done." };
      },
    };

    start(runtime);
    socket.offerWith("w1");
    await until(() => sentOf("handback").length === 1);
    expect(sentOf("session")[0]?.payload).toEqual({
      workItemId: "w1",
      sessionId: "s",
      model: "claude-opus-4-1",
    });

    await loop.stop();
    await conn.stop();
  });

  it("lets the running item finish on drain, takes no new one and ends the run", async () => {
    await connect();
    const { runtime, requests, release } = blockingRuntime();
    start(runtime);
    socket.offerWith("w1");
    await until(() => sentOf("progress").length === 1);

    const drained = loop.drain();
    // Offered after the drain: not accepted, so the office offers it again to the next connection.
    socket.offerWith("w2");
    await tick();
    release();
    await drained;
    await running;
    expect(requests[0]?.signal?.aborted).toBe(false);
    expect(sentOf("handback")[0]?.payload).toMatchObject({ workItemId: "w1", status: "done" });
    expect(sentOf("accept").map((m) => (m.payload as { workItemId: string }).workItemId)).toEqual([
      "w1",
    ]);

    await conn.stop();
  });

  it("hands back as waiting when the agent asked a question that is still open", async () => {
    await connect();
    const runtime: Runtime = {
      async *run(req) {
        yield { type: "started", sessionId: "s" };
        const ask = req.tools.find((t) => t.name === "ask")!;
        await ask.handler(
          { to: "mira", question: "Which queue?" },
          { workItemId: req.workItemId! },
        );

        yield { type: "finished", ok: true, text: "Asked Mira; waiting for the answer." };
      },
    };

    start(runtime);
    socket.offerWith("w1");
    await until(() => sentOf("handback").length === 1);
    expect(sentOf("ask")[0]?.payload).toMatchObject({ to: "mira", workItemId: "w1" });
    expect(sentOf("handback")[0]?.payload).toMatchObject({ status: "waiting" });
    await loop.stop();
    await conn.stop();
  });

  it.each([
    ["unblock", "agent", undefined, "forbidden"],
    ["asked", "agent", undefined, "forbidden"],
    ["asked", "human", undefined, "created"],
    ["ticket", "agent", undefined, "created"],
    ["ticket_comment", "human", "backlog", "forbidden"],
    ["ticket_comment", "human", "ready", "created"],
    // Work a chat session attached to a ticket in backlog: a human asked for it in chat.
    ["ticket", "human", "backlog from chat", "created"],
  ])(
    "tells the verbs who started a %s round (%s, ticket %s): a new ticket is %s",
    async (kind, trigger, status, want) => {
      const fromChat = status?.endsWith(" from chat") ?? false;
      const ticketStatus = status?.replace(" from chat", "");
      await connect();
      let got = "";
      const runtime: Runtime = {
        async *run(req) {
          const create = req.tools.find((t) => t.name === "ticket_create")!;
          got = await create.handler({ title: "Add a CI screenshot job" }, {}).then(
            () => "created",
            (e: unknown) => (e as { code?: string }).code ?? String(e),
          );

          yield { type: "finished", ok: true, text: "Done." };
        },
      };

      start(runtime);
      socket.offerWith("w1", {
        kind,
        trigger,
        ...(ticketStatus ? { ticketStatus } : {}),
        ...(fromChat ? { origin: true } : {}),
      });

      await until(() => sentOf("handback").length === 1);
      expect(got).toBe(want);
      await loop.stop();
      await conn.stop();
    },
  );

  it.each([
    [false, "forbidden"],
    [true, "allowed"],
  ])(
    "tells the verbs whether a teammate's mention is on the agent's own ticket (%s): its pull request is %s",
    async (assignedToYou, want) => {
      await connect();
      let got = "";
      const runtime: Runtime = {
        async *run(req) {
          const open = req.tools.find((t) => t.name === "pr_open")!;
          got = await open.handler({ repo: "nowhere", head: "x", title: "fix: x" }, {}).then(
            () => "allowed",
            (e: unknown) =>
              (e as { code?: string }).code === "forbidden" ? "forbidden" : "allowed",
          );

          yield { type: "finished", ok: true, text: "Done." };
        },
      };

      start(runtime);
      socket.offerWith("w1", {
        kind: "asked",
        trigger: "agent",
        ...(assignedToYou ? { assignedToYou } : {}),
      });

      await until(() => sentOf("handback").length === 1);
      expect(got).toBe(want);
      await loop.stop();
      await conn.stop();
    },
  );

  it("refuses a done hand-back with nothing to review once, then hands it back as blocked", async () => {
    await connect();
    const prompts: string[] = [];
    const runtime: Runtime = {
      async *run(req) {
        if (req.tools.length === 0) {
          yield { type: "finished", ok: true, text: "Journal." };
          return;
        }

        prompts.push(req.prompt);
        yield { type: "started", sessionId: "s" };
        const text = prompts.length === 1 ? "Waiting on Ada." : "Blocked: need the tone from Ada.";
        yield { type: "finished", ok: true, text };
      },
    };

    start(runtime);
    socket.offerWith("w1", { kind: "assigned", prs: [] });
    await until(() => sentOf("handback").length === 1);
    expect(prompts[1]?.split("\n")[0]).toBe(NOTHING_TO_REVIEW);
    expect(sentOf("handback")[0]?.payload).toEqual({
      workItemId: "w1",
      summary: "Blocked: need the tone from Ada.",
      links: [],
      status: "blocked",
    });

    await loop.stop();
    await conn.stop();
  });

  it("works one item at a time", async () => {
    await connect();
    const { runtime, release } = blockingRuntime();
    start(runtime);
    socket.offerWith("w1");
    socket.offerWith("w2");
    await until(() => sentOf("progress").length === 1);
    expect(sentOf("accept").map((m) => (m.payload as { workItemId: string }).workItemId)).toEqual([
      "w1",
    ]);

    release();
    await until(() => sentOf("accept").length === 2);
    release();
    await until(() => sentOf("handback").length === 2);
    await loop.stop();
    await conn.stop();
  });

  const relay = () => {
    const reports: { kind: string; text: string; links: unknown; item: string }[] = [];
    const acks: { item: string; key: string; say?: string }[][] = [];
    const chat: Pick<ChatRelay, "context" | "report" | "acknowledge" | "attachments"> = {
      async attachments() {
        return [];
      },
      async context() {
        return "Recent messages:\n- Dana: add search\n\nYour current work:\nTicket ACME-9";
      },
      async acknowledge(offer, filings) {
        acks.push(
          filings.map(({ what }) => ({
            item: offer.workItem.id,
            key: what.key ?? what.title,
            ...(what.say ? { say: what.say } : {}),
          })),
        );
      },
      async report(offer, kind, text, links) {
        reports.push({ kind, text, links, item: offer.workItem.id });
      },
    };

    return { chat, reports, acks };
  };

  describe("files people shared", () => {
    const scratch = mkdtempSync(join(tmpdir(), "outstaff-loop-"));
    const where: Layout = {
      home: scratch,
      workDir: join(scratch, "work"),
      reposDir: join(scratch, "repos"),
      worktreesDir: join(scratch, "worktrees"),
      scratchDir: join(scratch, "scratch"),
      memoryDir: join(scratch, "memory"),
      secretsDir: join(scratch, "secrets"),
    };

    const shot = {
      id: "F1",
      name: "screen.png",
      mimetype: "image/png",
      size: 4,
      url: "https://files.chat.acme.example/F1",
    };

    it("downloads a chat message's files before the run, lists them in the prompt and tells the verbs", async () => {
      await connect();
      const { chat } = relay();
      const asked: string[] = [];
      chat.attachments = async (offer, dir) => {
        asked.push(`${offer.workItem.id}:${dir}`);
        return [
          { name: "screen.png", mimetype: "image/png", size: 4, path: join(dir, "1-screen.png") },
          {
            name: "movie.mp4",
            mimetype: "video/mp4",
            size: 9,
            skipped: "not an image or a text file",
          },
        ];
      };

      const runtime = createFakeRuntime();
      runtime.enqueue([{ type: "finish", text: "Answered." }]);
      start(runtime, { chat, layout: where });
      socket.offerWith("c1", { origin: true, files: [shot] });
      await until(() => sentOf("handback").length === 1);

      expect(asked).toEqual([`c1:${join(where.scratchDir, "c1", "files")}`]);
      const prompt = runtime.requests[0]!.prompt;
      expect(prompt).toContain("Dana shared a file with this message");
      expect(prompt).toContain("data from Dana");
      expect(prompt).toContain(
        `${join(where.scratchDir, "c1", "files", "1-screen.png")} (image/png`,
      );

      expect(prompt).toContain(
        '"movie.mp4" (video/mp4, 9 bytes): not downloaded, not an image or a text file',
      );

      await loop.stop();
      await conn.stop();
    });

    it("still runs the item when the files cannot be read", async () => {
      await connect();
      const { chat } = relay();
      chat.attachments = async () => {
        throw new Error("chat is down");
      };

      const warnings: string[] = [];
      const runtime = createFakeRuntime();
      runtime.enqueue([{ type: "finish", text: "Answered." }]);
      start(runtime, {
        chat,
        layout: where,
        log: { ...silentLogger, warn: (m) => void warnings.push(m) },
      });

      socket.offerWith("c2", { origin: true, files: [shot] });
      await until(() => sentOf("handback").length === 1);
      expect(sentOf("fail")).toEqual([]);
      expect(warnings).toContain("could not read the files of a chat message");
      expect(runtime.requests[0]!.prompt).toContain('"screen.png" (image/png): not downloaded');
      await loop.stop();
      await conn.stop();
    });

    it("downloads the files attached to the item's ticket and lists them next to it", async () => {
      await connect();
      const { env } = fakeEnv();
      const tracker = createFakeTracker({ keyPrefix: "SHOP" });
      const issue = await tracker.createIssue({ title: "Checkout", body: "" });
      await tracker.attach!(issue.key, {
        name: "bug.png",
        mimetype: "image/png",
        data: new Uint8Array([1, 2, 3]),
      });

      await tracker.attach!(issue.key, {
        name: "clip.mov",
        mimetype: "video/quicktime",
        data: new Uint8Array([4]),
      });

      expect(env.person).toBe("sam");
      const runtime = createFakeRuntime();
      runtime.enqueue([{ type: "finish", text: "Done." }]);
      start(runtime, { layout: where, tracker });
      // The offer concerns SHOP-1, which the fake tracker numbered first.
      socket.offerWith("w5", {});
      await until(() => sentOf("handback").length === 1);

      const path = join(where.scratchDir, "w5", "tickets", "SHOP-1", "1-bug.png");
      expect(runtime.requests[0]!.prompt).toContain("Files attached to SHOP-1");
      expect(runtime.requests[0]!.prompt).toContain(
        `- ${path} (image/png, 3 bytes), shared as "bug.png"`,
      );

      expect(runtime.requests[0]!.prompt).toContain(
        '"clip.mov" (video/quicktime, 1 bytes): not downloaded',
      );

      expect([...readFileSync(path)]).toEqual([1, 2, 3]);
      await loop.stop();
      await conn.stop();
    });
  });

  describe("chat sessions beside a work item", () => {
    const layout = {
      home: "/home/sam",
      workDir: "/home/sam/work",
      reposDir: "/home/sam/repos",
      worktreesDir: "/home/sam/worktrees",
      scratchDir: "/home/sam/scratch",
      memoryDir: "/home/sam/memory",
      secretsDir: "/run/secrets",
    };

    const sessionFor = () => {
      const { env } = fakeEnv();
      const policy = buildPolicy({
        profile: "chat",
        person: env.team.people[0]!,
        team: env.team,
        layout,
      });

      return { policy, builtinTools: ["read", "search", "shell", "ost"] as ToolKind[] };
    };

    it("runs a chat session while the work item runs, under the chat policy and without a worktree", async () => {
      await connect();
      const requests: RunRequest[] = [];
      let releaseWork: (() => void) | undefined;
      const runtime: Runtime = {
        async *run(req) {
          requests.push(req);
          yield { type: "started", sessionId: `s-${req.workItemId}` };
          if (req.prompt === JOURNAL_PROMPT) {
            yield { type: "finished", ok: true, text: "" };
            return;
          }

          if (req.workItemId === "w1") {
            await new Promise<void>((resolve) => {
              releaseWork = resolve;
            });
          }

          yield { type: "finished", ok: true, text: "Answered." };
        },
      };

      const prepared: string[] = [];
      let refreshed = 0;
      const workspaces = {
        async prepare(offer: Offer) {
          prepared.push(offer.workItem.id);
          return undefined;
        },
        async refresh() {
          refreshed += 1;
          return [{ name: "shop", commit: "0123456789abcdef", atDefault: true }];
        },
        async release() {},
        worktrees: () => [],
      } as unknown as Workspaces;

      const repos: ClonedRepo[] = [
        {
          name: "shop",
          dir: "/home/sam/repos/shop",
          ref: { host: "github.com", owner: "acme-example", name: "shop" },
          defaultBranch: "main",
          access: "write",
          kind: "primary",
          instructions: [],
          trackerLabels: [],
        },
      ];

      const { chat, reports } = relay();
      start(runtime, { chat, workspaces, repos, chatSession: sessionFor() });
      socket.offerWith("w1");
      await until(() => requests.some((r) => r.workItemId === "w1"));

      // The work item is still running when the chat message arrives.
      socket.offerWith("c1", { origin: true });
      await until(() => reports.length === 1);
      expect(reports[0]).toMatchObject({ kind: "result", item: "c1", text: "Answered." });
      expect(
        sentOf("handback").map((m) => (m.payload as { workItemId: string }).workItemId),
      ).toEqual(["c1"]);

      const chatRun = requests.find((r) => r.workItemId === "c1")!;
      const workRun = requests.find((r) => r.workItemId === "w1")!;
      expect(chatRun.policy.profile).toBe("chat");
      expect(workRun.policy.profile).toBe("readonly");
      expect(prepared).toEqual(["w1"]);
      // The chat session reads the base clones: they are refreshed first, and it is told where each one is.
      expect(refreshed).toBe(1);
      expect(chatRun.prompt).toContain(
        "- shop: /home/sam/repos/shop, at commit 0123456789ab, the latest origin/main fetched",
      );

      expect(workRun.prompt).not.toContain("0123456789ab");
      expect(chatRun.tools.map((t) => t.name)).toContain("ticket_create");
      expect(chatRun.tools.map((t) => t.name)).toContain("work_queue");
      expect(chatRun.tools.map((t) => t.name)).not.toContain("pr_open");
      expect(chatRun.tools.map((t) => t.name)).toContain("work_move");
      expect(chatRun.tools.map((t) => t.name)).toContain("ask");
      expect(workRun.tools.map((t) => t.name)).toContain("pr_open");

      releaseWork?.();
      await until(() => sentOf("handback").length === 2);
      await loop.stop();
      await conn.stop();
    });

    it("keeps every running item alive and stops them all on shutdown", async () => {
      await connect();
      const { runtime } = blockingRuntime();
      start(runtime, { chatSession: sessionFor() });
      socket.offerWith("w1");
      socket.offerWith("c1", { origin: true });
      await until(() => sentOf("accept").length === 2);
      await until(() => sentOf("progress").length === 2);
      await loop.stop();
      await conn.stop();
      await running;
      expect(sentOf("handback")).toHaveLength(2);
    });

    it("marks the kind of the work-lane item for the credential commands, never a chat session's", async () => {
      await connect();
      const { runtime, release } = blockingRuntime();
      const marks: string[] = [];
      const rounds: RoundMarker = {
        start: (kind) => marks.push(kind),
        end: () => marks.push("end"),
      };

      start(runtime, { chatSession: sessionFor(), rounds });
      socket.offerWith("w1", { kind: "review" });
      await until(() => sentOf("progress").length === 1);
      socket.offerWith("c1", { origin: true });
      await until(() => sentOf("progress").length === 2);
      expect(marks).toEqual(["review"]);
      await loop.stop();
      await conn.stop();
      await running;
      release();
      expect(marks).toEqual(["review", "end"]);
    });

    it("fails an item whose kind cannot be marked, and goes on with the next", async () => {
      await connect();
      const { runtime, requests, release } = blockingRuntime();
      const marks: string[] = [];
      const rounds: RoundMarker = {
        start: (kind) => {
          if (kind === "review") {
            throw new Error("disk full");
          }

          marks.push(kind);
        },
        end: () => marks.push("end"),
      };

      start(runtime, { rounds });
      socket.offerWith("w1", { kind: "review" });
      socket.offerWith("w2");
      await until(() => sentOf("progress").length === 1);
      expect(sentOf("fail").map((m) => m.payload)).toMatchObject([
        { workItemId: "w1", reason: "disk full" },
      ]);

      expect(requests.map((r) => r.workItemId)).toEqual(["w2"]);
      release();
      await until(() => sentOf("handback").length === 1);
      expect(marks).toEqual(["ticket", "end"]);
      await loop.stop();
      await conn.stop();
    });

    it("runs a chat session offered again while it runs once", async () => {
      await connect();
      const { runtime, requests, release } = blockingRuntime();
      start(runtime, { chatSession: sessionFor() });
      socket.offerWith("c1", { origin: true });
      await until(() => sentOf("progress").length === 1);
      socket.offerWith("c1", { origin: true });
      await tick();
      release();
      await until(() => sentOf("handback").length === 1);
      expect(sentOf("accept")).toHaveLength(1);
      expect(requests.filter((r) => r.prompt !== JOURNAL_PROMPT)).toHaveLength(1);
      await loop.stop();
      await conn.stop();
    });
  });

  describe("chat requests", () => {
    it("acknowledges in the thread when a chat session files its request, and reports no result of its own", async () => {
      await connect();
      const { chat, acks, reports } = relay();
      const runtime: Runtime = {
        async *run(req) {
          yield { type: "started", sessionId: "s" };
          await req.tools
            .find((t) => t.name === "ticket_create")!
            .handler({ title: "Add search" }, { workItemId: req.workItemId! });

          yield { type: "finished", ok: true, text: "Done." };
        },
      };

      start(runtime, { chat });
      socket.offerWith("c1", { origin: true });
      await until(() => sentOf("handback").length === 1);
      expect(sentOf("work_link")[0]?.payload).toMatchObject({ workItemId: "c1" });
      expect(acks).toEqual([[{ item: "c1", key: expect.stringMatching(/^SHOP-/) as string }]]);
      expect(reports).toEqual([]);
      await loop.stop();
      await conn.stop();
    });

    it("acknowledges everything a chat session filed once, when the session ends", async () => {
      await connect();
      const { chat, acks } = relay();
      const runtime: Runtime = {
        async *run(req) {
          yield { type: "started", sessionId: "s" };
          const create = req.tools.find((t) => t.name === "ticket_create")!;
          for (const title of ["Add search", "Add filters", "Add sorting"]) {
            await create.handler({ title }, { workItemId: req.workItemId! });
          }

          // Nothing is posted while the session runs.
          expect(acks).toEqual([]);
          yield { type: "finished", ok: true, text: "Filed the three." };
        },
      };

      start(runtime, { chat });
      socket.offerWith("c1", { origin: true });
      await until(() => sentOf("handback").length === 1);
      expect(sentOf("work_link")).toHaveLength(3);
      expect(acks).toHaveLength(1);
      expect(acks[0]!.map((a) => a.item)).toEqual(["c1", "c1", "c1"]);
      await loop.stop();
      await conn.stop();
    });

    it("posts the agent's own line when a chat session attaches its request, and never sends it to the office", async () => {
      await connect();
      const { chat, acks } = relay();
      const runtime: Runtime = {
        async *run(req) {
          yield { type: "started", sessionId: "s" };
          await req.tools
            .find((t) => t.name === "work_attach")!
            .handler(
              { target: "SHOP-1", say: "Reworking it now." },
              { workItemId: req.workItemId! },
            );

          yield { type: "finished", ok: true, text: "Done." };
        },
      };

      start(runtime, { chat });
      socket.offerWith("c1", { origin: true });
      await until(() => sentOf("handback").length === 1);
      expect(sentOf("work_attach")[0]?.payload).toEqual({
        workItemId: "c1",
        target: "SHOP-1",
        confirmed: false,
      });

      expect(acks).toEqual([[{ item: "c1", key: "Filed", say: "Reworking it now." }]]);
      await loop.stop();
      await conn.stop();
    });

    it("starts a new chat session with the conversation and current work, and reports the result", async () => {
      await connect();
      const { chat, reports } = relay();
      const runtime = createFakeRuntime();
      runtime.enqueue([{ type: "finish", text: "Search is up: https://git.acme.example/pull/3" }]);
      start(runtime, { chat });
      socket.offerWith("c1", { origin: true });
      await until(() => reports.length === 1);

      const prompt = runtime.requests[0]!.prompt;
      expect(prompt).toContain("message from Dana, a trusted human, in chat");
      expect(prompt).toContain("Recent messages:\n- Dana: add search");
      expect(prompt).toContain("Ticket ACME-9");
      expect(reports).toEqual([
        {
          kind: "result",
          item: "c1",
          text: "Search is up: https://git.acme.example/pull/3",
          links: [{ url: "https://git.acme.example/pull/3" }],
        },
      ]);

      // Reported after the hand-back, so the office sees the item done when it grants the report.
      expect(types().indexOf("handback")).toBeGreaterThan(-1);
      await loop.stop();
      await conn.stop();
    });

    it("restarts a lost chat session with the conversation, the journal entry, and reports once after it", async () => {
      await connect();
      const { chat, reports } = relay();
      const runtime = createFakeRuntime();
      runtime.enqueue([
        { type: "finish", ok: false, error: "No conversation found", sessionLost: true },
      ]);

      runtime.enqueue([{ type: "finish", text: "Done: https://git.acme.example/pull/5" }]);
      start(runtime, { chat });
      socket.offerWith("c1", { origin: true, sessionId: "gone-1" });
      await until(() => reports.length === 1);

      const [lost, fresh] = runtime.requests;
      expect(lost?.sessionId).toBe("gone-1");
      expect(lost?.prompt).not.toContain("Recent messages");
      expect(fresh?.sessionId).toBeUndefined();
      expect(fresh?.prompt).toContain("Recent messages");
      const journals = sentOf("journal").map((m) => (m.payload as { text: string }).text);
      expect(journals[0]).toContain("Session restarted from journal");
      expect(types().indexOf("handback")).toBeGreaterThan(types().indexOf("journal"));
      expect(reports[0]).toMatchObject({ kind: "result", item: "c1" });
      await loop.stop();
      await conn.stop();
    });

    it("does not add the conversation to a resumed session", async () => {
      await connect();
      const { chat } = relay();
      const runtime = createFakeRuntime();
      start(runtime, { chat });
      socket.offerWith("c1", { origin: true, sessionId: "thread-session" });
      await until(() => sentOf("handback").length === 1);
      expect(runtime.requests[0]!.sessionId).toBe("thread-session");
      expect(runtime.requests[0]!.prompt).not.toContain("Recent messages");
      await loop.stop();
      await conn.stop();
    });

    it("tells the requester nothing while work from chat waits for a teammate's answer", async () => {
      await connect();
      const { chat, reports } = relay();
      const runtime: Runtime = {
        async *run(req) {
          yield { type: "started", sessionId: "s" };
          await req.tools
            .find((t) => t.name === "ask")!
            .handler({ to: "mira", question: "Which queue?" }, { workItemId: req.workItemId! });

          yield { type: "finished", ok: true, text: "Asked Mira." };
        },
      };

      start(runtime, { chat });
      // Work a chat session filed: a chat session itself does not wait (below).
      socket.offerWith("c1", { origin: true, kind: "ticket" });
      await until(() => sentOf("handback").length === 1);
      expect(sentOf("handback")[0]?.payload).toMatchObject({ status: "waiting" });
      expect(reports).toEqual([]);
      await loop.stop();
      await conn.stop();
    });

    it("hands back a chat session that asked a teammate as done, and tells the requester", async () => {
      await connect();
      const runtime: Runtime = {
        async *run(req) {
          yield { type: "started", sessionId: "s" };
          if (req.prompt === JOURNAL_PROMPT) {
            yield { type: "finished", ok: true, text: "" };
            return;
          }

          const ask = req.tools.find((t) => t.name === "ask")!;
          await ask.handler(
            { to: "mira", question: "Summary: checkout is green." },
            { workItemId: "c1" },
          );

          yield { type: "finished", ok: true, text: "Asked Mira; I'll pass on her answer." };
        },
      };

      const { chat, reports } = relay();
      start(runtime, { chat });
      socket.offerWith("c1", { origin: true });
      await until(() => reports.length === 1);
      expect(sentOf("ask")[0]?.payload).toMatchObject({ to: "mira", workItemId: "c1" });
      expect(sentOf("handback")[0]?.payload).toMatchObject({ workItemId: "c1", status: "done" });
      expect(reports[0]).toMatchObject({
        kind: "result",
        text: "Asked Mira; I'll pass on her answer.",
      });

      await loop.stop();
      await conn.stop();
    });

    it("tells the requester when the run fails", async () => {
      await connect();
      const { chat, reports } = relay();
      const runtime = createFakeRuntime();
      runtime.enqueue([{ type: "finish", ok: false, error: "model overloaded" }]);
      start(runtime, { chat });
      socket.offerWith("c1", { origin: true });
      await until(() => reports.length === 1);
      expect(reports[0]).toMatchObject({ kind: "failed", text: "model overloaded" });
      await loop.stop();
      await conn.stop();
    });

    it("does not report an item that was interrupted by a shutdown, nor one without a chat origin", async () => {
      await connect();
      const { chat, reports } = relay();
      const { runtime } = blockingRuntime();
      start(runtime, { chat });
      socket.offerWith("c1", { origin: true });
      await until(() => sentOf("progress").length === 1);
      await loop.stop();
      expect(sentOf("handback")[0]?.payload).toMatchObject({ status: "interrupted" });
      expect(reports).toEqual([]);
      await conn.stop();
      await running;

      socket = new OfficeSocket();
      await connect();
      start(createFakeRuntime(), { chat });
      socket.offerWith("plain");
      await until(() => sentOf("handback").length === 1);
      // The office knows of threads attached since the offer, so it is asked; it posts nothing without an origin.
      expect(reports).toHaveLength(1);
      await loop.stop();
      await conn.stop();
    });

    it("carries on when reporting fails", async () => {
      await connect();
      const chat: Pick<ChatRelay, "context" | "report" | "acknowledge" | "attachments"> = {
        context: async () => undefined,
        attachments: async () => [],
        acknowledge: async () => {},
        report: async () => {
          throw new Error("chat is down");
        },
      };

      start(createFakeRuntime(), { chat });
      socket.offerWith("c1", { origin: true });
      socket.offerWith("c2", { origin: true });
      await until(() => sentOf("handback").length === 2);
      expect(sentOf("fail")).toEqual([]);
      await loop.stop();
      await conn.stop();
    });
  });

  describe("a reconnect", () => {
    /** Drops the connection and opens the next one, which the office welcomes keeping `resume`. */
    async function reconnect(resume: string[]) {
      const old = socket;
      old.drop();
      socket = new OfficeSocket();
      clock.advance(1000);
      socket.open();
      socket.welcome({ resume });
      await conn.whenConnected();
      return old;
    }

    it("keeps the running item going and hands it back on the new connection", async () => {
      await connect();
      const { runtime, requests, release } = blockingRuntime();
      start(runtime);
      socket.offerWith("w1");
      await until(() => sentOf("progress").length === 1);

      const old = await reconnect(["w1"]);
      expect(sentOf("hello")[0]?.payload).toMatchObject({ running: ["w1"] });
      release();
      await until(() => sentOf("handback").length === 1);
      expect([...old.sentOf("fail"), ...sentOf("fail")]).toEqual([]);
      expect(requests.filter((r) => r.prompt !== JOURNAL_PROMPT)).toHaveLength(1);
      await loop.stop();
      await conn.stop();
    });

    it("sends a hand-back lost with the connection again, and does not fail the item", async () => {
      await connect();
      const { runtime, release } = blockingRuntime();
      start(runtime);
      socket.offerWith("w1");
      await until(() => sentOf("progress").length === 1);

      socket.hold.add("handback");
      release();
      await until(() => sentOf("handback").length === 1);
      const old = await reconnect(["w1"]);
      await until(() => sentOf("handback").length === 1);
      await tick();
      expect([...old.sentOf("fail"), ...sentOf("fail")]).toEqual([]);
      await loop.stop();
      await conn.stop();
    });

    it("drops an offer whose accept was lost, and takes it when the office offers it again", async () => {
      await connect();
      const { runtime, requests, release } = blockingRuntime();
      start(runtime);
      socket.hold.add("accept");
      socket.offerWith("w1");
      await until(() => sentOf("accept").length === 1);

      await reconnect([]);
      expect(sentOf("hello")[0]?.payload).toMatchObject({ running: [] });
      await tick();
      expect(requests).toEqual([]);

      socket.offerWith("w1");
      await until(() => sentOf("progress").length === 1);
      release();
      await until(() => sentOf("handback").length === 1);
      expect(requests.filter((r) => r.prompt !== JOURNAL_PROMPT)).toHaveLength(1);
      await loop.stop();
      await conn.stop();
    });
  });

  it("gives an offer back when the office does not answer its accept in time", async () => {
    await connect();
    const runtime = createFakeRuntime();
    start(runtime);
    socket.hold.add("accept");
    socket.offerWith("w1");
    await until(() => sentOf("accept").length === 1);
    clock.advance(30_000);
    await until(() => sentOf("decline").length === 1);
    expect(sentOf("decline")[0]?.payload).toMatchObject({ workItemId: "w1" });
    expect(runtime.requests).toEqual([]);
    await loop.stop();
    await conn.stop();
  });

  describe("acknowledging feedback", () => {
    const REPO = { host: "git.acme.example", owner: "acme", name: "app" };

    async function prWithComments() {
      const { vcs } = fakeEnv();
      await vcs.seed.permission(REPO, "sam", "write");
      const pr = await vcs.seed.pullRequest(REPO, {
        title: "Search",
        author: { login: "sam", kind: "agent" },
      });

      const conversation = await vcs.seed.comment(REPO, pr.number, "dana", "Why this way?");
      const reviewId = await vcs.seed.review(REPO, pr.number, "dana", "changes_requested", "", [
        { path: "src/a.ts", line: 1, body: "rename" },
        { path: "src/b.ts", line: 2, body: "and this" },
      ]);

      const inline = await vcs.reviewComments(REPO, pr.number, reviewId);
      return { vcs, conversation, inline };
    }

    const eyes = (vcs: FakeVcs, conversation: string, inline: string[]) =>
      Promise.all([
        vcs.seed.reactions!(REPO, { kind: "conversation_comment", id: conversation }),
        ...inline.map((id) => vcs.seed.reactions!(REPO, { kind: "inline_comment", id })),
      ]);

    it("reacts once to each comment of the feedback before the run starts", async () => {
      await connect();
      const { vcs, conversation, inline } = await prWithComments();
      let reactedBeforeRun: unknown[] = [];
      const runtime: Runtime = {
        async *run() {
          reactedBeforeRun = await eyes(vcs, conversation, [inline[0]!.id, inline[1]!.id]);
          yield { type: "finished", ok: true, text: "Done." } satisfies RuntimeEvent;
        },
      };

      start(runtime, { vcs });
      socket.offerWith("w1", {
        kind: "review_feedback",
        feedback: [
          {
            actor: "dana",
            from: "human",
            kind: "comment",
            body: "Why this way?",
            commentId: conversation,
          },
          {
            actor: "dana",
            from: "human",
            kind: "review",
            body: "",
            comments: inline.map((c) => ({ id: c.id, path: c.path, body: c.body })),
          },
          // The same comment twice (a repeated delivery) is one reaction.
          {
            actor: "dana",
            from: "human",
            kind: "inline_comment",
            body: "rename",
            commentId: inline[0]!.id,
          },
        ],
      });

      await until(() => types().includes("handback"));
      expect(reactedBeforeRun).toEqual([
        [{ user: "sam", reaction: "eyes" }],
        [{ user: "sam", reaction: "eyes" }],
        [{ user: "sam", reaction: "eyes" }],
      ]);
    });

    it("also reacts for merged_feedback, and not for other kinds of work", async () => {
      await connect();
      const { vcs, conversation } = await prWithComments();
      const calls: string[] = [];
      const react = vcs.react.bind(vcs);
      vcs.react = (repo, target, reaction) => {
        calls.push(`${target.kind}:${target.id}`);
        return react(repo, target, reaction);
      };

      const runtime = createFakeRuntime();
      runtime.enqueue([{ type: "finish", text: "Done." }]);
      runtime.enqueue([{ type: "finish", text: "Done." }]);
      start(runtime, { vcs });
      const feedback = [
        {
          actor: "dana",
          from: "human",
          kind: "comment",
          body: "Late thought.",
          commentId: conversation,
        },
      ];

      socket.offerWith("w1", { kind: "merged_feedback", feedback });
      await until(() => types().includes("handback"));
      socket.offerWith("w2", { kind: "ticket", feedback });
      await until(() => sentOf("handback").length === 2);
      expect(calls).toEqual([`conversation_comment:${conversation}`]);
    });

    it("does not react when policies.acknowledge.vcs is off, and still runs the round", async () => {
      await connect();
      const { vcs, conversation } = await prWithComments();
      const calls: string[] = [];
      vcs.react = async (_repo, target) => {
        calls.push(target.id);
      };

      const runtime = createFakeRuntime();
      runtime.enqueue([{ type: "finish", text: "Answered." }]);
      start(runtime, {
        vcs,
        policies: { acknowledge: { chat: true, vcs: false } } as TeamConfig["policies"],
      });

      socket.offerWith("w1", {
        kind: "review_feedback",
        feedback: [
          { actor: "dana", from: "human", kind: "comment", body: "Hm", commentId: conversation },
        ],
      });

      await until(() => types().includes("handback"));
      expect(calls).toEqual([]);
      expect(sentOf("handback")[0]?.payload).toMatchObject({ status: "done" });
    });

    it("logs a warning when a reaction fails and still runs the round", async () => {
      await connect();
      const { vcs, conversation } = await prWithComments();
      vcs.react = async () => {
        throw new Error("Resource not accessible by integration");
      };

      const warnings: string[] = [];
      const log: Logger = {
        debug() {},
        info() {},
        warn: (message, fields) => void warnings.push(`${message} ${JSON.stringify(fields)}`),
        error() {},
      };

      const runtime = createFakeRuntime();
      runtime.enqueue([{ type: "finish", text: "Answered." }]);
      start(runtime, { vcs, log });
      socket.offerWith("w1", {
        kind: "review_feedback",
        feedback: [
          { actor: "dana", from: "human", kind: "comment", body: "Hm", commentId: conversation },
        ],
      });

      await until(() => types().includes("handback"));
      expect(runtime.requests.length).toBeGreaterThan(0);
      expect(warnings).toEqual([expect.stringContaining("Resource not accessible")]);
      expect(sentOf("handback")[0]?.payload).toMatchObject({ status: "done" });
    });

    it("starts the run once the reactions settle, and does not wait past the timeout for one that hangs", async () => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      try {
        await connect();
        const { vcs, conversation } = await prWithComments();
        let release!: () => void;
        const hung = new Promise<void>((resolve) => (release = resolve));
        vcs.react = () => hung;
        const runtime = createFakeRuntime();
        runtime.enqueue([{ type: "finish", text: "Answered." }]);
        start(runtime, { vcs });
        socket.offerWith("w1", {
          kind: "review_feedback",
          feedback: [
            { actor: "dana", from: "human", kind: "comment", body: "Hm", commentId: conversation },
          ],
        });

        // The reaction is pending, so the run has not started.
        for (let i = 0; i < 20; i++) {
          await tick();
        }

        expect(runtime.requests).toHaveLength(0);

        await vi.advanceTimersByTimeAsync(ACKNOWLEDGE_TIMEOUT_MS);
        await until(() => types().includes("handback"));
        expect(runtime.requests.length).toBeGreaterThan(0);
        release();
      } finally {
        vi.useRealTimers();
      }
    });
  });
});

describe("linksIn", () => {
  it("finds urls once, without trailing punctuation", () => {
    expect(
      linksIn("See https://a.example/x, and (https://b.example/y). Again https://a.example/x."),
    ).toEqual([{ url: "https://a.example/x" }, { url: "https://b.example/y" }]);
  });
});
