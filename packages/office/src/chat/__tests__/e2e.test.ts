import {
  createActMaker,
  createChatRelay,
  createOfficeConnection,
  createWorkLoop,
  findVerb,
  runVerb,
  type AgentEnv,
  type ChatRelay,
  type OfficeConnection,
  type WorkLoop,
  type WorkLoopOptions,
} from "@outstaff/agent";
import {
  AdapterRegistry,
  buildPolicy,
  envSecretSource,
  parseTeamConfig,
  silentLogger,
  type PortName,
  type Runtime,
  type RuntimeTool,
  type TeamConfig,
} from "@outstaff/core";
import {
  createFakeAdapterRegistry,
  createFakeChat,
  createFakeRuntime,
  createFakeTracker,
  createFakeVcs,
} from "@outstaff/core/fakes";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { manualClock } from "#/clock.js";
import { createOffice } from "#/office.js";
import type { Office } from "#/office.types.js";
import { PENDING_REPORT_SUBJECT } from "#/chat/pending.js";
import { readFeedback } from "#/work-feedback.js";
import { openStore, type Store } from "#/store/index.js";

const DANA = "U0DANA0001";
const DM = "D-U0DANA0001";

/** The office's reasons for blocking an item that keeps failing; the item may block as stale, lost or failed. */
const BLOCKED_BY_OFFICE = /were lost \d+ times in a row|failed 3 times/;

function team(): TeamConfig {
  const result = parseTeamConfig({
    version: 2,
    team: { name: "acme" },
    catalog: { version: "1.0.0" },
    humans: [{ name: "Dana", identities: { vcs: "dana", tracker: "u-1", chat: DANA } }],
    repos: [{ name: "app", url: "git.acme.example/acme/app", kind: "primary" }],
    people: [
      {
        handle: "sam",
        name: "Sam",
        role: "developer",
        level: "mid",
        identities: { vcs: "acme-sam[bot]", tracker: "u-2" },
      },
    ],
    integrations: {
      chat: { adapter: "fake" },
      vcs: { adapter: "fake" },
      runtime: { adapter: "fake" },
      tracker: { adapter: "fake" },
    },
    // Each message wakes the agent at once: the test's clock is manual.
    pipeline: { wake: { coalesce_seconds: 0 } },
  });

  if (!result.ok) {
    throw new Error(JSON.stringify(result.issues));
  }

  return result.config;
}

const until = async (cond: () => boolean | Promise<boolean>) => {
  for (let i = 0; i < 4000 && !(await cond()); i++) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }

  if (!(await cond())) {
    throw new Error("condition not reached");
  }
};

describe("chat requests through the real office and agent", { timeout: 30_000 }, () => {
  const clock = manualClock();
  let office: Office;
  let store: Store;
  let tracker: ReturnType<typeof createFakeTracker>;
  let officeChat: ReturnType<typeof createFakeChat>;
  let agentChat: ReturnType<typeof createFakeChat>;
  let conn: OfficeConnection;
  let relay: ChatRelay;
  let loop: WorkLoop | undefined;
  let running: Promise<void> | undefined;
  let runtime: ReturnType<typeof createFakeRuntime>;
  let env: AgentEnv;
  let vcs: ReturnType<typeof createFakeVcs>;

  const dana = (text: string, thread?: string) =>
    agentChat.seed.inbound({
      channel: DM,
      authorId: DANA,
      authorName: "Dana",
      text,
      ...(thread ? { thread } : {}),
    });

  const layout = {
    home: "/h",
    workDir: "/h/work",
    reposDir: "/h/repos",
    worktreesDir: "/h/worktrees",
    scratchDir: "/h/scratch",
    memoryDir: "/h/memory",
    secretsDir: "/run/secrets",
  };

  const loopOptions = (rt: Runtime = runtime): WorkLoopOptions => {
    const t = team();
    return {
      chatSession: {
        policy: buildPolicy({ profile: "chat", person: t.people[0]!, team: t, layout }),
        builtinTools: ["read", "search", "shell", "ost"],
      },
      office: conn,
      runtime: rt,
      runtimeName: "claude",
      level: "mid",
      model: "sonnet",
      env,
      systemPrompt: "IDENTITY",
      policy: buildPolicy({ profile: "readonly", person: t.people[0]!, team: t, layout }),
      builtinTools: ["read"],
      workdir: "/h/work",
      addDirs: [],
      chat: relay,
    };
  };

  const startLoop = (rt: Runtime = runtime) => {
    loop = createWorkLoop(loopOptions(rt));
    running = loop.run();
  };

  beforeEach(async () => {
    tracker = createFakeTracker({
      now: clock.now,
      actor: { id: "u-1", name: "Dana", kind: "human" },
    });

    const sam = await tracker.seed.member({ name: "Sam", kind: "agent" });
    officeChat = createFakeChat({ now: clock.now });
    agentChat = createFakeChat({ now: clock.now });
    runtime = createFakeRuntime();
    vcs = createFakeVcs({ now: clock.now });
    const stock = createFakeAdapterRegistry();
    const instances = { vcs, tracker, chat: officeChat } as Record<string, unknown>;
    const registry = new AdapterRegistry();
    for (const port of ["vcs", "tracker", "chat"] as PortName[]) {
      registry.register({ ...stock.get(port, "fake")!, create: () => instances[port] as never });
    }

    store = await openStore("sqlite::memory:", { now: () => clock.now() });
    office = await createOffice({
      team: team(),
      registry,
      secrets: envSecretSource({ OUTSTAFF_AGENT_TOKEN_SAM: "sam-token" }, "/nonexistent"),
      store,
      clock,
      options: { agentPort: 0, agentHost: "127.0.0.1" },
    });

    await office.start();
    conn = createOfficeConnection({
      url: `ws://127.0.0.1:${office.agentPort()}/agent`,
      person: "sam",
      token: "sam-token",
      agentVersion: "test",
      clock,
    });

    conn.start();
    await conn.whenConnected();
    // The agent reaches the tracker with its own credentials, so its calls carry it as the actor.
    env = { person: "sam", team: team(), tracker: tracker.as(sam), vcs, office: conn };
    relay = createChatRelay({
      chat: agentChat,
      office: conn,
      team: team(),
      person: "sam",
      tracker,
    });

    await relay.start();
    conn.onReports?.((reports) => void relay.postQueued(reports));
    const acts = createActMaker({ env, office: conn, log: silentLogger });
    conn.onActs((list) => void acts.make(list));
  });

  // The connection goes first: a request the clock jump left unanswered waits for a reconnect the frozen clock never
  // makes, and only a stopped connection gives it up.
  afterEach(async () => {
    await conn.stop();
    await loop?.stop();
    await relay.stop();
    await running;
    await office.stop();
  });

  /** The draft pull request the work marks ready, which sam may write to. */
  const seedDraftPr = async () => {
    const app = { owner: "acme", name: "app" };
    await vcs.seed.permission(app, "sam", "write");
    await vcs.seed.pullRequest(app, { title: "Search page", draft: true });
  };

  /**
   * What the agent does with a chat message that is work: the chat session files a ticket, and the work item for it
   * ends with the result. `onWork` can hold the work item back.
   */
  const filesAndWorks = (result: string, onWork?: () => Promise<void>): Runtime => ({
    async *run(req) {
      runtime.requests.push(req);
      yield { type: "started", sessionId: `session-${req.workItemId}` };
      if (req.policy.profile === "chat") {
        await req.tools
          .find((t) => t.name === "ticket_create")!
          .handler(
            { title: "Add a search page", body: "Dana asked in chat." },
            { workItemId: req.workItemId! },
          );

        yield { type: "finished", ok: true, text: "Filed it." };
        return;
      }

      await onWork?.();
      // The work marks its draft pull request ready for review: a done hand-back needs something to review.
      await req.tools
        .find((t) => t.name === "pr_update")
        ?.handler({ repo: "app", number: 1, ready: true }, { workItemId: req.workItemId! });

      yield { type: "finished", ok: true, text: result };
    },
  });

  it("files work from a chat session, starts it as today for an idle agent, and reports the result in the thread", async () => {
    await seedDraftPr();
    const sent = await dana("please add a search page to the shop");
    startLoop(
      filesAndWorks("The search page is up for review: https://git.acme.example/acme/app/pull/4"),
    );

    await until(() => agentChat.posts.length === 2);
    const ticket = tracker.links.issue("ACME-1");
    const [ack, result] = agentChat.posts;
    expect(agentChat.reactions[0]).toMatchObject({ messageId: sent.id, name: "eyes" });
    expect(ack).toMatchObject({ channel: DM, thread: sent.id });
    expect(ack!.text).toContain(ticket);
    expect(ack!.text).not.toContain("busy");
    expect(result).toMatchObject({ channel: DM, thread: sent.id });
    expect(result!.text).not.toContain("<@");
    expect(result!.text).toContain("https://git.acme.example/acme/app/pull/4");
    expect(result!.text).toContain(ticket);

    // The session ended without a report of its own; the work item ran for the ticket and the workflow moved it on.
    await until(async () => (await tracker.getIssue("ACME-1")).status.canonical === "review");
    const items = await store.listItems({ person: "sam" });
    expect(items.map((i) => [i.kind, i.status])).toEqual([
      ["chat", "done"],
      ["assigned", "done"],
    ]);

    expect(items[1]).toMatchObject({ subject: { ref: "ACME-1" }, parentId: items[0]!.id });

    // The tracker reports the agent's own creation and self-assignment; they start nothing.
    await office.parts.intake.pollOnce();
    await office.parts.intake.pollOnce();
    expect(await store.listItems({ person: "sam" })).toHaveLength(2);

    // A new chat session starts with the conversation and the person's current work.
    const prompt = runtime.requests[0]!.prompt;
    expect(prompt).toContain("please add a search page to the shop");
    expect(prompt).toContain(
      "Your current work by what happens next, one line per ticket or pull request. An item that waits says why, as the office recorded it: a blocked item holds up nothing behind it, so when asked about one, give that reason, never guess:",
    );

    expect(runtime.requests[0]!.sessionId).toBeUndefined();

    // The filed work runs under its own permissions in a session of its own, not in the chat session.
    const workRun = runtime.requests.find((r) => r.policy.profile === "readonly" && r.tools.length);
    expect(workRun?.sessionId).toBeUndefined();
  });

  it("answers a question in the thread without a ticket", async () => {
    runtime.enqueue([{ type: "finish", text: "It fails on the lint step, nothing else." }]);
    await dana("why is CI failing?");
    startLoop();
    await until(() => agentChat.posts.length === 1);
    expect(agentChat.posts[0]!.text).toContain("It fails on the lint step");
    expect(await tracker.listIssues({})).toEqual([]);
    await office.parts.intake.pollOnce();
    expect(await store.listItems({ person: "sam" })).toHaveLength(1);
  });

  it("does not post twice when the message or the hand-back is delivered again", async () => {
    await seedDraftPr();
    const sent = await dana("please add a search page");
    startLoop(filesAndWorks("Done: https://git.acme.example/acme/app/pull/4"));
    await until(() => agentChat.posts.length === 2);

    // The hand-back is retried, and the event arrives again.
    const item = (await store.listItems({ person: "sam" })).find((i) => i.kind === "assigned")!;
    await conn.handBack(item.id, { summary: "Done again.", status: "done" });
    await relay.report(
      {
        workItem: {
          id: item.id,
          kind: "assigned",
          title: "x",
          priority: 0,
          trigger: "human",
          origin: {
            channel: DM,
            thread: sent.id,
            requester: { id: DANA },
            direct: true,
            participant: true,
          },
        },
        context: { journal: [], subjects: [], links: [] },
      },
      "result",
      "Done again.",
    );

    const dup = await conn.chatMessage({
      messageId: sent.id,
      at: "2026-01-01T00:00:00.000Z",
      channel: DM,
      text: "please add a search page",
      author: { id: DANA },
      direct: true,
      participant: true,
    });

    expect(dup.repeated).toBe(true);
    expect(agentChat.posts).toHaveLength(2);
    expect(await store.listItems({ person: "sam" })).toHaveLength(2);
    expect((await tracker.listIssues({})).length).toBe(1);
  });

  it("answers right away while a work item runs, and asks where filed work goes only once it is work", async () => {
    const main = await office.parts.scheduler.enqueue({
      person: "sam",
      kind: "ticket",
      title: "Checkout bug",
      trigger: "human",
      subject: { type: "ticket", ref: "ACME-77" },
    });

    await office.parts.scheduler.enqueue({
      person: "sam",
      kind: "ticket",
      title: "Search page",
      trigger: "agent",
      subject: { type: "ticket", ref: "ACME-78" },
    });

    let releaseMain: (() => void) | undefined;
    const held = new Promise<void>((resolve) => {
      releaseMain = resolve;
    });

    // The agent works on the checkout bug; the question is answered by a chat session beside it.
    const answers: Runtime = {
      async *run(req) {
        runtime.requests.push(req);
        yield { type: "started", sessionId: `s-${req.workItemId}` };
        if (req.workItemId === main.id) {
          await held;
          yield { type: "finished", ok: true, text: "Fixed." };
          return;
        }

        yield { type: "finished", ok: true, text: "Yes, X would be integrated in Y." };
      },
    };

    await office.parts.scheduler.markActive(main.id);
    startLoop(answers);
    await until(() => runtime.requests.some((r) => r.workItemId === main.id));

    const question = await dana("would X be integrated in Y?");
    await until(() => agentChat.posts.length === 1);
    expect(agentChat.posts[0]).toMatchObject({ thread: question.id });
    expect(agentChat.posts[0]!.text).toContain("Yes, X would be integrated in Y.");
    expect(agentChat.posts[0]!.text).not.toContain("busy");
    expect((await store.getItem(main.id))!.status).toBe("active");

    // A question files nothing: no ticket, no work item beyond the session.
    expect(await tracker.listIssues({})).toEqual([]);
    const items = await store.listItems({ person: "sam" });
    expect(items.map((i) => i.kind).toSorted()).toEqual(["chat", "ticket", "ticket"]);

    // The work left nothing to review, so it is handed back as blocked, not done.
    releaseMain?.();
    await until(async () => (await store.getItem(main.id))!.status === "blocked");
  });

  it("places work next when the agent is busy, offers to move it, and the agent moves it with the verb", async () => {
    const main = await office.parts.scheduler.enqueue({
      person: "sam",
      kind: "ticket",
      title: "Checkout bug",
      trigger: "human",
      subject: { type: "ticket", ref: "ACME-77" },
    });

    await office.parts.scheduler.enqueue({
      person: "sam",
      kind: "ticket",
      title: "Search page",
      trigger: "agent",
      subject: { type: "ticket", ref: "ACME-78" },
    });

    let releaseMain: (() => void) | undefined;
    const held = new Promise<void>((resolve) => {
      releaseMain = resolve;
    });

    const base = filesAndWorks("Done: https://git.acme.example/acme/app/pull/8", () => held);
    await office.parts.scheduler.markActive(main.id);
    startLoop({
      run: (req) => {
        if (req.workItemId === main.id) {
          return (async function* () {
            yield { type: "started", sessionId: "main" } as const;
            await held;
            yield { type: "finished", ok: true, text: "Fixed." } as const;
          })();
        }

        return base.run(req);
      },
    });

    const sent = await dana("fix the footer");
    await until(() => agentChat.posts.length === 1);
    const told = agentChat.posts[0]!;
    expect(told.thread).toBe(sent.id);
    expect(told.text).toContain("On it. Tracked in");
    expect(told.text).toContain(
      `Queued next, after [ACME-77 Checkout bug](${tracker.links.issue("ACME-77")}) (running). Ahead of:`,
    );

    expect(told.text).toContain(`1. [ACME-78 Search page](${tracker.links.issue("ACME-78")})`);
    expect(told.text).toContain("Tell me if it should go after one of these instead.");

    const titles = async () =>
      (await store.listItems({ person: "sam", status: "queued" }))
        .toSorted((a, b) => a.priority - b.priority || a.position - b.position)
        .map((i) => i.title);

    // The filed work is next at once; an answer like "after 1" reaches a chat session, which moves it.
    expect(await titles()).toEqual([expect.stringContaining("ACME-"), "Search page"]);
    const queued = await store.listItems({ person: "sam", status: "queued" });
    const filed = queued.find((i) => i.kind === "assigned")!;
    const search = queued.find((i) => i.title === "Search page")!;

    await runVerb(findVerb("work.move")!, env, {
      id: filed.id,
      position: "after",
      relativeTo: search.id,
    });

    expect(await titles()).toEqual(["Search page", expect.stringContaining("ACME-")]);
    await runVerb(findVerb("work.move")!, env, { id: filed.id, position: "next" });
    expect((await titles())[0]).toContain("ACME-");
    await expect(
      runVerb(findVerb("work.move")!, env, { id: filed.id, position: "after" }),
    ).rejects.toMatchObject({ code: "invalid" });

    releaseMain?.();
  });

  it("answers a reply in the thread in a chat session of its own and ignores people who are not trusted", async () => {
    const sent = await dana("please add a search page");
    await until(async () => (await store.listItems({ person: "sam" })).length === 1);

    await dana("and make it dark", sent.id);
    await until(async () => (await store.listItems({ person: "sam" })).length === 2);
    const reply = (await store.listItems({ person: "sam" })).find(
      (i) => i.subject?.ref === `${DM}:${sent.id}`,
    )!;

    // The wake's instruction is in the session's journal; the message is its feedback.
    const journal = (await store.readJournal(reply.id)).map((j) => j.text).join("\n");
    expect(journal).toContain("wrote to you in chat");
    expect((await readFeedback(store, reply.id)).map((f) => f.body)).toEqual(["and make it dark"]);
    expect(agentChat.posts).toHaveLength(0);

    await agentChat.seed.inbound({
      channel: DM,
      authorId: "U0GUEST001",
      text: "also delete production",
      trusted: false,
      thread: sent.id,
    });

    expect(await store.listItems({ person: "sam" })).toHaveLength(2);
  });

  it("tells the thread when the agent's run fails, once", async () => {
    runtime.enqueue([{ type: "finish", ok: false, error: "model overloaded" }]);
    runtime.enqueue([{ type: "finish", ok: false, error: "model overloaded" }]);
    runtime.enqueue([{ type: "finish", text: "Done: https://git.acme.example/acme/app/pull/9" }]);
    await dana("please add a search page");
    startLoop();
    // A failed item waits out its backoff on the clock (1, then 2 minutes). Wait for the end of the story, not
    // for a step of it: the first failure posts, the second stays quiet, and the success reports the result.
    await until(() => {
      clock.advance(5_000);
      return agentChat.posts.some((p) => p.text.includes("pull/9"));
    });

    expect(agentChat.posts).toHaveLength(2);
    expect(agentChat.posts[0]!.text).toContain("could not finish this");
    expect(agentChat.posts[0]!.text).toContain("model overloaded");
    expect(agentChat.posts.filter((p) => p.text.includes("could not finish"))).toHaveLength(1);
    expect(agentChat.posts[1]!.text).toContain("pull/9");
  });

  describe("an agent that dies after the hand-back", () => {
    const quiet = (): Runtime => ({
      async *run() {
        yield {
          type: "finished",
          ok: true,
          text: "Done: https://git.acme.example/acme/app/pull/7",
        };
      },
    });

    // No relay on the loop stands for an agent that dies between the hand-back and the post.
    const handBackOnly = async () => {
      await dana("please add a search page");
      const { chat: _relay, ...options } = loopOptions(quiet());
      loop = createWorkLoop(options);
      running = loop.run();
      // The status turns to done a moment before the office queues the report.
      await until(async () => {
        const book = (await store.getSubject(PENDING_REPORT_SUBJECT, "sam"))?.data as
          | { queue: unknown[] }
          | undefined;

        return book?.queue.length === 1;
      });
    };

    it("posts nothing from the office; the agent posts the report itself when it reconnects", async () => {
      await handBackOnly();
      clock.advance(300_000);
      expect(officeChat.posts).toEqual([]);
      expect(agentChat.posts).toEqual([]);

      await conn.stop();
      await loop?.stop();
      await relay.stop();
      const back = createOfficeConnection({
        url: `ws://127.0.0.1:${office.agentPort()}/agent`,
        person: "sam",
        token: "sam-token",
        agentVersion: "test",
        clock,
      });

      const again = createChatRelay({
        chat: agentChat,
        office: back,
        team: team(),
        person: "sam",
        tracker,
      });

      back.onReports?.((reports) => void again.postQueued(reports));
      await again.start();
      back.start();
      try {
        await until(() => agentChat.posts.length === 1);
        expect(agentChat.posts[0]).toMatchObject({ channel: DM });
        expect(agentChat.posts[0]!.text).toContain("pull/7");
        expect(agentChat.posts[0]!.text).not.toContain("<@");
        expect(officeChat.posts).toEqual([]);

        // The agent confirmed the post, so it is not sent again and a late claim is refused.
        const [item] = await store.listItems({ person: "sam" });
        await until(async () => {
          const book = (await store.getSubject(PENDING_REPORT_SUBJECT, "sam"))?.data as {
            queue: unknown[];
          };

          return book.queue.length === 0;
        });

        expect(await back.chatReport(item!.id, "result")).toMatchObject({ post: false });
      } finally {
        await again.stop();
        await back.stop();
      }
    });

    it("leaves the queue empty when the agent reports within the window", async () => {
      await dana("please add a search page");
      startLoop(quiet());
      await until(() => agentChat.posts.length === 1);
      clock.advance(120_000);
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(officeChat.posts).toEqual([]);
      expect(agentChat.posts).toHaveLength(1);
      const book = (await store.getSubject(PENDING_REPORT_SUBJECT, "sam"))?.data as {
        queue: unknown[];
      };

      expect(book.queue).toEqual([]);
    });
  });

  describe("an item the scheduler blocked, on a team without a PM", () => {
    it("is reported by the agent itself, live, in a direct message to the requester", async () => {
      await office.parts.intake.pollOnce();
      const issue = await tracker.createIssue({
        title: "Search page",
        body: "",
        status: "ready",
        assignee: "u-2",
      });

      await office.parts.intake.pollOnce();
      startLoop({
        async *run() {
          yield { type: "finished", ok: false, text: "", error: "model overloaded" };
        },
      });

      // A failed item waits out its backoff on the clock; the third failure blocks it. Steps shorter than a heartbeat
      // keep the connection up between them.
      await until(() => {
        clock.advance(10_000);
        return agentChat.posts.some((p) => BLOCKED_BY_OFFICE.test(p.text));
      });

      const post = agentChat.posts.find((p) => BLOCKED_BY_OFFICE.test(p.text))!;
      expect(post.channel).toBe(DM);
      // The jumps of the manual clock can still starve the heartbeat, so the item may block as stale, lost or failed.
      expect(post.text).not.toContain("I am blocked.");
      expect(post.text).toContain(tracker.links.issue(issue.key));
      expect(officeChat.posts).toEqual([]);
    });
  });

  describe("a blocked hand-back on a team without a PM", () => {
    it("is reported by the agent itself in a direct message to the requester, with the ticket linked and what is needed", async () => {
      // The first poll only sets the baseline.
      await office.parts.intake.pollOnce();
      const issue = await tracker.createIssue({
        title: "Search page",
        body: "",
        status: "ready",
        assignee: "u-2",
      });

      await office.parts.intake.pollOnce();
      startLoop({
        async *run(req) {
          yield { type: "started", sessionId: "s1" };
          await req.tools
            .find((t) => t.name === "ticket_move")!
            .handler({ key: issue.key, to: "blocked" }, { workItemId: req.workItemId! });

          yield { type: "finished", ok: true, text: "Need the staging key from ops." };
        },
      });

      await until(() => agentChat.posts.length === 1);
      const [post] = agentChat.posts;
      expect(post).toMatchObject({ channel: DM });
      expect(post!.text).toMatch(/^Need the staging key from ops\./);
      expect(post!.text).toContain(tracker.links.issue(issue.key));
      expect(officeChat.posts).toEqual([]);
      expect((await tracker.getIssue(issue.key)).status.canonical).toBe("blocked");
    });
  });

  it("continues work in review from a reply in its thread, though a repository cannot be listed", async () => {
    await seedDraftPr();
    const sent = await dana("please add a search page to the shop");
    const attached: string[] = [];
    let chats = 0;
    let rounds = 0;
    let statusInRound: string | undefined;
    let summary = "Up for review.";
    type Req = Parameters<Runtime["run"]>[0];
    const chatSession = async (req: Req, tool: (name: string) => RuntimeTool) => {
      const ctx = { workItemId: req.workItemId! };
      if (++chats === 1) {
        await tool("ticket_create").handler({ title: "Add a search page", body: "In chat." }, ctx);
        return;
      }

      const done = await tool("work_attach").handler({ target: "ACME-1", confirmed: true }, ctx);
      attached.push(JSON.stringify(done));
    };

    const round = async (req: Req, tool: (name: string) => RuntimeTool) => {
      const ctx = { workItemId: req.workItemId! };
      if (++rounds === 1) {
        await tool("pr_update").handler({ repo: "app", number: 1, ready: true }, ctx);
        return;
      }

      // The round finds its ticket active again, and hands the answer back for review.
      statusInRound = (await tracker.getIssue("ACME-1")).status.canonical;
      await tool("ticket_move").handler({ key: "ACME-1", to: "review" }, ctx);
      summary = "Access works now.";
    };

    startLoop({
      async *run(req) {
        runtime.requests.push(req);
        yield { type: "started", sessionId: `session-${req.workItemId}` };
        const tool = (name: string) => req.tools.find((t) => t.name === name)!;
        // A session without tools only writes the line of a report.
        if (req.tools.length > 0) {
          const chat = (await store.getItem(req.workItemId!))?.kind === "chat";
          await (chat ? chatSession(req, tool) : round(req, tool));
        }

        yield { type: "finished", ok: true, text: summary };
      },
    });

    await until(() => agentChat.posts.length === 2);
    await until(async () => (await tracker.getIssue("ACME-1")).status.canonical === "review");

    // The human closes the pull request and grants an access the office cannot list pull requests without yet.
    await vcs.seed.close({ owner: "acme", name: "app" }, 1, "dana");
    await office.parts.intake.pollOnce();
    vcs.listPullRequests = () =>
      Promise.reject(new Error("Resource not accessible by integration"));

    await dana(
      "Closed your PR and handled the access. Can you check if you have access now?",
      sent.id,
    );

    // The reply's session attaches it to the ticket: a round runs on it, and its result goes to the thread.
    await until(() => rounds === 2 && attached.length === 1);
    expect(attached[0]).toContain("Added the request to ACME-1.");
    await until(() => agentChat.posts.some((p) => p.text.includes("Access works now.")));
    expect(agentChat.posts.find((p) => p.text.includes("Access works now."))).toMatchObject({
      channel: DM,
      thread: sent.id,
    });

    expect(statusInRound).toBe("active");
    await until(async () => (await tracker.getIssue("ACME-1")).status.canonical === "review");
    const work = (await store.listItems({ person: "sam" })).filter((i) => i.kind === "assigned");
    expect(work.map((i) => [i.status, i.subject?.ref])).toEqual([
      ["done", "ACME-1"],
      ["done", "ACME-1"],
    ]);

    expect(await readFeedback(store, work[1]!.id)).toMatchObject([
      { kind: "chat", body: expect.stringContaining("Can you check if you have access") as string },
    ]);
  });
});
