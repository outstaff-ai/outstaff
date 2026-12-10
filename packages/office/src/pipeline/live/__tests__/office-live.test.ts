import { createActMaker, createOfficeConnection, type OfficeConnection } from "@outstaff/agent";
import {
  AdapterRegistry,
  envSecretSource,
  parseTeamConfig,
  silentLogger,
  type Member,
  type PortName,
  type TeamConfig,
} from "@outstaff/core";
import {
  createFakeAdapterRegistry,
  createFakeChat,
  createFakeTracker,
  createFakeVcs,
  type FakeTracker,
} from "@outstaff/core/fakes";
import { afterEach, describe, expect, it } from "vitest";
import { manualClock } from "#/clock.js";
import { createOffice } from "#/office.js";
import type { Office } from "#/office.types.js";
import { openStore, type Store } from "#/store/index.js";
import { ITEM_WOKEN_SUBJECT } from "#/pipeline/live/wake.js";
import type { Trace } from "#/pipeline/trace.types.js";

const OFFICE_ACCOUNT: Member = { id: "u-1", name: "Office", kind: "agent" };

function team(): TeamConfig {
  const result = parseTeamConfig({
    version: 2,
    team: { name: "acme" },
    catalog: { version: "1.0.0" },
    humans: [
      { name: "Ada Admin", identities: { vcs: "ada-admin", tracker: "u-ada", chat: "U-ada" } },
    ],
    repos: [{ name: "shop", url: "git.acme.example/acme-example/shop", kind: "primary" }],
    people: [
      {
        handle: "sam",
        name: "Sam",
        role: "developer",
        level: "mid",
        identities: { tracker: "u-sam", vcs: "acme-sam[bot]" },
      },
      {
        handle: "pia",
        name: "Pia",
        role: "pm",
        level: "mid",
        identities: { tracker: "u-pia" },
      },
    ],
    integrations: {
      chat: { adapter: "fake" },
      vcs: { adapter: "fake" },
      runtime: { adapter: "fake" },
      tracker: { adapter: "fake" },
    },
    // These scenarios are about what a wake carries; coalescing and the idle pull have their own.
    policies: { pull_ready: false },
    pipeline: { wake: { coalesce_seconds: 0 }, notify: { debounce_seconds: 1 } },
  });

  if (!result.ok) {
    throw new Error(JSON.stringify(result.issues));
  }

  return result.config;
}

/** The fake tracker hands out ids in order; these are the members the team file names. */
async function seedMembers(tracker: FakeTracker) {
  const ada = await tracker.seed.member({ name: "Ada Admin", kind: "human" });
  const sam = await tracker.seed.member({ name: "Sam", kind: "agent" });
  const pia = await tracker.seed.member({ name: "Pia", kind: "agent" });
  return { ada, sam, pia };
}

describe("the office with the event pipeline live", () => {
  const clock = manualClock();
  let office: Office | undefined;
  let conn: OfficeConnection | undefined;
  let store: Store;

  afterEach(async () => {
    await conn?.stop();
    await office?.stop();
    conn = undefined;
    office = undefined;
  });

  async function start() {
    const vcs = createFakeVcs({ now: clock.now });
    const tracker = createFakeTracker({ now: clock.now, actor: OFFICE_ACCOUNT });
    const { ada, sam, pia } = await seedMembers(tracker);
    const config = team();
    config.humans![0]!.identities.tracker = ada.id;
    config.people[0]!.identities!.tracker = sam.id;
    config.people[1]!.identities!.tracker = pia.id;
    const chat = createFakeChat({ now: clock.now });
    const stock = createFakeAdapterRegistry();
    const instances = { vcs, tracker, chat } as Record<string, unknown>;
    const registry = new AdapterRegistry();
    for (const port of ["vcs", "tracker", "chat"] as PortName[]) {
      registry.register({ ...stock.get(port, "fake")!, create: () => instances[port] as never });
    }

    store = await openStore("sqlite::memory:", { now: () => clock.now() });
    office = await createOffice({
      team: config,
      registry,
      secrets: envSecretSource(
        { OUTSTAFF_AGENT_TOKEN_SAM: "sam-token", OUTSTAFF_AGENT_TOKEN_PIA: "pia-token" },
        "/nonexistent",
      ),
      store,
      clock,
      options: { agentPort: 0, agentHost: "127.0.0.1" },
    });

    await office.start();
    await office.parts.intake.pollOnce();
    return { tracker, vcs, config, ada, sam, pia, registry };
  }

  /**
   * Sam's agent process (or another person's): its connection to the office, which makes its acts with its own
   * tracker account.
   */
  function agent(
    tracker: FakeTracker,
    config: TeamConfig,
    sam: Member,
    chat = createFakeChat({ now: clock.now }),
    person = "sam",
  ) {
    const c = createOfficeConnection({
      url: `ws://127.0.0.1:${office!.agentPort()}/agent`,
      person,
      token: `${person}-token`,
      agentVersion: "test",
      clock,
    });

    const acts = createActMaker({
      env: { team: config, tracker: tracker.as(sam), chat },
      office: c,
      log: silentLogger,
    });

    c.onActs((list) => void acts.make(list));
    c.start();
    return c;
  }

  const until = async (check: () => Promise<boolean>) => {
    for (let i = 0; i < 200 && !(await check()); i++) {
      await new Promise((r) => setTimeout(r, 10));
    }
  };

  const traces = async () => (await store.listTraces({ limit: 200 })).map((t) => t.data as Trace);

  it("wakes the assignee, and has sam's own process make the hand-back's changes as sam", async () => {
    const { tracker, config, ada, sam } = await start();
    conn = agent(tracker, config, sam);
    await conn.whenConnected();

    const issue = await tracker.as(ada).createIssue({
      title: "Search",
      body: "",
      status: "ready",
      assignee: sam.id,
    });

    await tracker.as(ada).assign(issue.key, sam.id);
    await office!.parts.intake.pollOnce();
    const offer = await conn.offers()[Symbol.asyncIterator]().next();
    const item = offer.value!.workItem;
    expect(item).toMatchObject({ kind: "assigned" });
    expect((await store.readJournal(item.id)).map((j) => j.text)).toContain(
      `${issue.key} is assigned to you. Work on it the way the repository asks.`,
    );

    // Accepting the item starts the work: sam's process makes the ticket active for it, and the office's state follows
    // from the act's answer.
    await conn.accept(item.id, { runtime: "claude", level: "mid", model: "sonnet" });
    await until(async () => office!.parts.workState.ticketStatus(issue.key) === "active");
    expect((await tracker.getIssue(issue.key)).status.canonical).toBe("active");

    await conn.handBack(item.id, {
      summary: "Built it.",
      status: "done",
      toReview: ["opened pull request acme/app#1"],
    });

    const resultOf = async () => {
      const back = (await traces()).find((t) => t.event.type === "agent.handed_back");
      return back?.results?.[`${back.event.id}:hand_back_done`];
    };

    await until(async () => (await resultOf())?.status === "done");
    expect(await resultOf()).toMatchObject({
      status: "done",
      results: [`moved ${issue.key} to review`],
    });

    // In review, and still sam's: the human is told in chat, not given the ticket.
    const done = await tracker.getIssue(issue.key);
    expect(done.status.canonical).toBe("review");
    expect(done.assignee?.id).toBe(sam.id);
    const history = (await tracker.events()).events.filter((e) => e.key === issue.key);
    // Every change is sam's: the start of the work and the hand-back, with no note, since the history shows them.
    const moves = history.filter((e) => e.type === "moved");
    expect(moves.map((e) => [e.data["to"], e.actor.id])).toEqual([
      ["active", sam.id],
      ["review", sam.id],
    ]);

    expect(await tracker.listComments(issue.key)).toEqual([]);

    expect(history.some((e) => e.actor.id === OFFICE_ACCOUNT.id)).toBe(false);

    // The office read the ticket again from the answer: its state has the move before the tracker's feed says so.
    expect(office!.parts.workState.ticketStatus(issue.key)).toBe("review");

    const begun = (await traces()).find((t) => t.event.type === "agent.started")!;
    expect(begun.event).toMatchObject({
      id: expect.stringMatching(new RegExp(`^workstate:started:${item.id}:`)),
      subject: { ticket: issue.key },
      actor: { kind: "agent", id: "sam" },
      data: { workItem: item.id, kind: "assigned" },
    });

    expect(begun.results?.[`${begun.event.id}:start_marks_active`]).toMatchObject({
      status: "done",
      results: [`moved ${issue.key} to active`],
    });
  });

  it("hands in the tickets the item made with its own: in review, or with the pull request it opened", async () => {
    const { tracker, vcs, config, ada, sam } = await start();
    conn = agent(tracker, config, sam);
    await conn.whenConnected();
    const issue = await tracker.as(ada).createIssue({
      title: "Checkout",
      body: "",
      status: "ready",
      assignee: sam.id,
    });

    await tracker.as(ada).assign(issue.key, sam.id);
    await office!.parts.intake.pollOnce();
    const item = (await conn.offers()[Symbol.asyncIterator]().next()).value!.workItem;
    await conn.accept(item.id, { runtime: "claude", level: "mid", model: "sonnet" });
    await until(async () => office!.parts.workState.ticketStatus(issue.key) === "active");

    // Sam splits the work: a part already in review, a part whose pull request it just opened, and one for later.
    const made = async (title: string, status: "review" | "active" | "backlog") => {
      const t = await tracker.as(sam).createIssue({ title, body: "", status, assignee: sam.id });
      await conn!.workMade({ workItemId: item.id, ticket: t.key });
      return t.key;
    };

    const review = await made("Cart half", "review");
    const opened = await made("Index half", "active");
    const later = await made("Later", "backlog");
    const repo = { host: "git.acme.example", owner: "acme-example", name: "shop" };
    const { number } = await vcs.seed.pullRequest(repo, {
      title: "Index half",
      body: `Closes ${opened}`,
      author: { login: "sam", kind: "agent" },
    });

    await conn.workMade({ workItemId: item.id, pr: { repo, number }, ticket: opened });
    expect(await store.listItemRefs(item.id)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: "ticket", ref: review, role: "created" }),
        expect.objectContaining({
          type: "pr",
          ref: `git.acme.example/acme-example/shop#${number}`,
        }),
      ]),
    );

    await conn.handBack(item.id, { summary: "Split in three.", status: "done" });
    const resultOf = async () => {
      const back = (await traces()).find((t) => t.event.type === "agent.handed_back");
      return back?.results?.[`${back.event.id}:hand_back_done`];
    };

    await until(async () => (await resultOf())?.status === "done");
    expect(await resultOf()).toMatchObject({
      results: [`moved ${issue.key} to review`, `moved ${opened} to review`],
    });

    for (const key of [issue.key, review, opened]) {
      expect(await tracker.getIssue(key)).toMatchObject({
        status: { canonical: "review" },
        assignee: { id: sam.id },
      });
    }

    expect((await tracker.getIssue(later)).status.canonical).toBe("backlog");
  });

  it("has sam tell the requester in a direct message, once no other notice came for a while", async () => {
    const { tracker, config, ada, sam } = await start();
    const chat = createFakeChat({ now: clock.now });
    conn = agent(tracker, config, sam, chat);
    await conn.whenConnected();
    const issue = await tracker.as(ada).createIssue({
      title: "Greeting",
      body: "",
      status: "ready",
      assignee: sam.id,
    });

    await tracker.as(ada).assign(issue.key, sam.id);
    await office!.parts.intake.pollOnce();
    const offer = await conn.offers()[Symbol.asyncIterator]().next();
    const item = offer.value!.workItem;
    await conn.accept(item.id, { runtime: "claude", level: "mid", model: "sonnet" });
    await until(async () => office!.parts.workState.ticketStatus(issue.key) === "active");
    await conn.handBack(item.id, {
      summary: "I added the greeting and handed the item back as done.",
      message: "Added the greeting to the home page.",
      status: "done",
      toReview: ["opened pull request acme/app#1"],
    });

    await until(async () => (await traces()).some((t) => t.event.type === "agent.handed_back"));
    expect(chat.posts).toEqual([]);

    clock.advance(1_100);
    await until(async () => chat.posts.length > 0);
    expect(chat.posts.map((p) => [p.channel, p.text])).toEqual([
      [
        await chat.openDirect("U-ada"),
        `Added the greeting to the home page.\nReady for your review: [${issue.key}](${tracker.links.issue(issue.key)}) Greeting`,
      ],
    ]);
  });

  it("queues the act of an offline agent and has it made once the agent connects", async () => {
    const { tracker, config, sam } = await start();
    const issue = await tracker.createIssue({ title: "Cart", body: "", status: "active" });
    await office!.parts.intake.pollOnce();
    await office!.parts.pipeline.judge({
      id: "office:handed_back:1",
      type: "agent.handed_back",
      at: clock.now().toISOString(),
      subject: { ticket: issue.key },
      actor: { kind: "agent", id: "sam" },
      data: { workItem: "w-1", kind: "assigned", status: "done" },
    });

    const recordOf = async () =>
      (await traces()).find((t) => t.event.id === "office:handed_back:1")?.results?.[
        "office:handed_back:1:hand_back_done"
      ];

    expect((await recordOf())?.status).toBe("queued");
    expect((await tracker.getIssue(issue.key)).status.canonical).toBe("active");

    conn = agent(tracker, config, sam);
    await conn.whenConnected();
    await until(async () => (await recordOf())?.status === "done");
    expect(await recordOf()).toMatchObject({ status: "done" });
    expect((await tracker.getIssue(issue.key)).status.canonical).toBe("review");
    const moves = (await tracker.events()).events.filter((e) => e.type === "moved");
    expect(moves.map((e) => e.actor.id)).toEqual([sam.id]);
  });

  it("wakes the PM once for a blocked hand-back: the echo of the assignment sam's process made wakes no one", async () => {
    const { tracker, config, ada, sam, pia } = await start();
    conn = agent(tracker, config, sam);
    await conn.whenConnected();
    const issue = await tracker.as(ada).createIssue({
      title: "Rotate the staging key",
      body: "",
      status: "ready",
      assignee: sam.id,
    });

    await tracker.as(ada).assign(issue.key, sam.id);
    await office!.parts.intake.pollOnce();
    const offer = await conn.offers()[Symbol.asyncIterator]().next();
    const item = offer.value!.workItem;
    await conn.accept(item.id, { runtime: "claude", level: "mid", model: "sonnet" });
    await until(async () => office!.parts.workState.ticketStatus(issue.key) === "active");
    await conn.handBack(item.id, {
      summary: "The staging credentials are missing.",
      status: "blocked",
    });

    const resultOf = async () => {
      const back = (await traces()).find((t) => t.event.type === "agent.handed_back");
      return back?.results?.[`${back.event.id}:hand_back_blocked_to_pm`];
    };

    await until(async () => (await resultOf())?.status === "done");
    const blocked = await tracker.getIssue(issue.key);
    expect([blocked.status.canonical, blocked.assignee?.id]).toEqual(["blocked", pia.id]);

    // The tracker reports the act's changes as sam's: "assigned to pia by sam". They are the act's echo.
    await office!.parts.intake.pollOnce();
    const echo = (await traces()).find(
      (t) => t.event.type === "ticket.assigned" && t.event.actor.id === "sam",
    )!;

    const back = (await traces()).find((t) => t.event.type === "agent.handed_back")!;
    expect(echo.event.data["echo"]).toBe(`${back.event.id}:hand_back_blocked_to_pm`);
    expect(echo.aggregation).toMatchObject([
      {
        policy: "assigned_to_assignee",
        outcome: "rejected",
        reason: expect.stringMatching(/^the echo of act /),
      },
    ]);

    // Pia has one item for the hand-back: the unblock.
    const items = await store.listItems({ person: "pia" });
    expect(items.map((i) => i.kind)).toEqual(["unblock"]);

    // Pia's own assignment back to sam is not an echo: it wakes him.
    await tracker.as(pia).assign(issue.key, sam.id);
    await office!.parts.intake.pollOnce();
    const answer = (await traces()).find(
      (t) => t.event.type === "ticket.assigned" && t.event.actor.id === "pia",
    )!;

    expect(answer.event.data["echo"]).toBeUndefined();
    expect(answer.decisions).toMatchObject([
      { type: "wake", person: "sam", policy: "assigned_to_assignee" },
    ]);

    // The hand-off stays: pia was woken once in all, and the ticket is sam's.
    expect((await store.listItems({ person: "pia" })).map((i) => i.kind)).toEqual(["unblock"]);
    expect((await tracker.getIssue(issue.key)).assignee?.id).toBe(sam.id);
  });

  it("asks the human once when the PM escalates: the blocked agent's question, linked, and her line", async () => {
    const { tracker, config, ada, sam, pia } = await start();
    conn = agent(tracker, config, sam);
    await conn.whenConnected();
    const issue = await tracker.as(ada).createIssue({
      title: "Pick the export's scope",
      body: "",
      status: "ready",
      assignee: sam.id,
    });

    await tracker.as(ada).assign(issue.key, sam.id);
    await office!.parts.intake.pollOnce();
    const work = (await conn.offers()[Symbol.asyncIterator]().next()).value!.workItem;
    await conn.accept(work.id, { runtime: "claude", level: "mid", model: "sonnet" });
    await until(async () => office!.parts.workState.ticketStatus(issue.key) === "active");
    // Ada adds to the ticket while sam works: a second round of his is queued for later.
    await tracker.as(ada).comment(issue.key, "Also keep the CSV columns as they are.");
    await office!.parts.intake.pollOnce();
    await until(async () =>
      (await store.listItems({ person: "sam" })).some((i) => i.status === "queued"),
    );

    const question = await tracker
      .as(sam)
      .comment(issue.key, "Blocked: reply 1, 2 or 3.\n1. Mock it\n2. Wait\n3. Drop it");

    await conn.handBack(work.id, { summary: "Needs a pick.", status: "blocked" });
    await until(async () => office!.parts.workState.assignee(issue.key)?.id === "pia");
    await conn.stop();

    // Pia's agent process takes the unblock round and cannot answer it: she hands back blocked, with her line.
    const chat = createFakeChat({ now: clock.now });
    const reports: unknown[] = [];
    conn = agent(tracker, config, pia, chat, "pia");
    conn.onReports?.((r) => void reports.push(...r));
    await conn.whenConnected();
    const unblock = (await conn.offers()[Symbol.asyncIterator]().next()).value!.workItem;
    expect(unblock.kind).toBe("unblock");
    await conn.accept(unblock.id, { runtime: "claude", level: "mid", model: "sonnet" });
    await conn.handBack(unblock.id, {
      summary: "Only ada can pick.",
      message: "The approved plan does not settle this.\nReply 1, 2 or 3: sam recommends 1.",
      status: "blocked",
    });

    await until(async () => (await tracker.getIssue(issue.key)).assignee?.id === ada.id);
    const escalated = await tracker.getIssue(issue.key);
    expect([escalated.status.canonical, escalated.assignee?.id]).toEqual(["blocked", ada.id]);
    // Her round ended as handed off, not as a blocked item of hers.
    expect((await store.getItem(unblock.id))?.status).toBe("done");

    clock.advance(1_100);
    await until(async () => chat.posts.length > 0);
    await office!.parts.intake.pollOnce();
    clock.advance(1_100);
    await new Promise((r) => setTimeout(r, 50));
    expect(chat.posts.map((p) => [p.channel, p.text])).toEqual([
      [
        await chat.openDirect("U-ada"),
        `[sam's question](${question.url}):\nBlocked: reply 1, 2 or 3.\n1. Mock it\n2. Wait\n3. Drop it\n\nThe approved plan does not settle this.\nBlocked, needs you: [${issue.key}](${tracker.links.issue(issue.key)}) Pick the export's scope`,
      ],
    ]);

    // No comment of hers on the ticket, and no blocked report of her round for the requester.
    const comments = await tracker.listComments(issue.key);
    expect(comments.map((c) => c.author.id)).toEqual([ada.id, sam.id]);
    expect(reports).toEqual([]);
    await conn.stop();

    // Sam's queued round starts before ada answers, takes the ticket back, and ends blocked again.
    conn = agent(tracker, config, sam);
    await conn.whenConnected();
    const stale = (await conn.offers()[Symbol.asyncIterator]().next()).value!.workItem;
    await conn.accept(stale.id, { runtime: "claude", level: "mid", model: "sonnet" });
    await until(async () => office!.parts.workState.assignee(issue.key)?.id === "sam");
    await conn.handBack(stale.id, { summary: "Still waits on the pick.", status: "blocked" });

    // The ticket goes back to ada at once: no second unblock round for pia, no comment, no message.
    await until(async () => (await tracker.getIssue(issue.key)).assignee?.id === ada.id);
    await office!.parts.intake.pollOnce();
    clock.advance(1_100);
    await new Promise((r) => setTimeout(r, 50));
    expect((await tracker.getIssue(issue.key)).status.canonical).toBe("blocked");
    expect((await store.listItems({ person: "pia" })).map((i) => i.id)).toEqual([unblock.id]);
    expect(chat.posts).toHaveLength(1);
    expect((await tracker.listComments(issue.key)).map((c) => c.author.id)).toEqual([
      ada.id,
      sam.id,
    ]);
  });

  it("wakes the PM once when the tracker reports the round's start only after the blocked hand-back", async () => {
    const { tracker, config, ada, sam, pia } = await start();
    conn = agent(tracker, config, sam);
    await conn.whenConnected();
    // Ada gives sam the ticket, then takes it back before he starts: his round's start takes it again.
    const issue = await tracker.as(ada).createIssue({
      title: "Rotate the staging key",
      body: "",
      status: "ready",
      assignee: sam.id,
    });

    await office!.parts.intake.pollOnce();
    await tracker.as(ada).assign(issue.key, ada.id);
    await office!.parts.intake.pollOnce();
    const item = (await conn.offers()[Symbol.asyncIterator]().next()).value!.workItem;
    await conn.accept(item.id, { runtime: "claude", level: "mid", model: "sonnet" });
    await until(async () => office!.parts.workState.assignee(issue.key)?.id === "sam");

    // Sam is blocked at once. The tracker's feed has not been read since the round started.
    await conn.handBack(item.id, { summary: "The staging key is missing.", status: "blocked" });
    await until(async () => office!.parts.workState.assignee(issue.key)?.id === "pia");

    // Now it is: the start's assignment and move, then the hand-back's, each the echo of its own act.
    await office!.parts.intake.pollOnce();
    const echoes = (await traces())
      .filter((t) => t.event.actor.id === "sam" && t.event.type.startsWith("ticket."))
      .toSorted((a, b) => a.event.id.localeCompare(b.event.id, undefined, { numeric: true }))
      .map((t) => `${t.event.type} ${String(t.event.data["echo"]).split(":").at(-1)}`);

    expect(echoes).toEqual([
      "ticket.assigned start_marks_active",
      "ticket.moved start_marks_active",
      "ticket.moved hand_back_blocked_to_pm",
      "ticket.assigned hand_back_blocked_to_pm",
    ]);

    expect((await store.listItems({ person: "pia" })).map((i) => i.kind)).toEqual(["unblock"]);
    expect((await tracker.getIssue(issue.key)).assignee?.id).toBe(pia.id);
  });

  /** The trace of the ticket's `n`th comment, once it is judged. */
  const commentTrace = async (key: string, n = 1) => {
    const comments = async () =>
      (await traces())
        .filter((t) => t.event.type === "ticket.commented" && t.event.subject.ticket === key)
        .toSorted((a, b) => a.event.at.localeCompare(b.event.at));

    await until(async () => (await comments()).length >= n);
    return (await comments())[n - 1]!;
  };

  const decided = (trace: Trace) =>
    trace.decisions.map((d) => (d.type === "wake" ? `wake ${d.person} (${d.kind})` : d.type));

  it("judges a comment read with the ticket's close as written on the open ticket, and wakes its agent", async () => {
    const { tracker, ada, sam } = await start();
    const issue = await tracker.as(ada).createIssue({
      title: "Plan the import",
      body: "",
      status: "backlog",
      assignee: sam.id,
    });

    await tracker.as(ada).transition(issue.key, "active");
    await office!.parts.intake.pollOnce();

    // The human approves in a comment and closes the ticket seconds later; one poll reads both, and the office reads
    // the ticket closed when it judges the comment.
    clock.advance(1_000);
    await tracker.as(ada).comment(issue.key, "All good on my side, go ahead with the cleanup.");
    clock.advance(7_000);
    await tracker.as(ada).transition(issue.key, "done");
    await office!.parts.intake.pollOnce();

    const trace = await commentTrace(issue.key);
    expect(decided(trace)).toEqual(["wake sam (ticket_comment)"]);
    expect(trace.policies.find((p) => p.policy === "ticket_comment_to_agent")?.reason).toBe(
      "all conditions hold",
    );

    expect(trace.decisions[0]).toMatchObject({
      instruction: expect.stringContaining(`${issue.key}'s status now: done.`),
    });

    // The close was judged too, before the comment: there was no work on the ticket to stop yet.
    expect((await traces()).some((t) => t.event.type === "ticket.closed")).toBe(true);
    expect(
      (await store.listItems({ person: "sam" })).map((i) => [i.kind, i.status]),
    ).toContainEqual(["ticket_comment", "queued"]);
  });

  it("wakes the agent a human mentions on a ticket closed long before; a comment there without one wakes no one", async () => {
    const { tracker, ada } = await start();
    const issue = await tracker
      .as(ada)
      .createIssue({ title: "Old work", body: "", status: "review" });

    await office!.parts.intake.pollOnce();
    await tracker.as(ada).transition(issue.key, "done");
    await office!.parts.intake.pollOnce();

    clock.advance(3_600_000);
    await tracker.as(ada).comment(issue.key, "Thanks, all fine.");
    await office!.parts.intake.pollOnce();
    expect(decided(await commentTrace(issue.key))).toEqual(["drop"]);

    clock.advance(60_000);
    await tracker.as(ada).comment(issue.key, "@pia can you check the follow-ups of this?");
    await office!.parts.intake.pollOnce();
    const trace = await commentTrace(issue.key, 2);
    expect(decided(trace)).toEqual(["wake pia (asked)"]);
    expect(trace.decisions[0]).toMatchObject({
      instruction: expect.stringContaining(
        `${issue.key}'s status now: done. A done or canceled ticket stays closed unless the comment asks to reopen it.`,
      ),
    });
  });

  it("wakes the agent that asked the human on a ticket closed since with the human's answer there, once", async () => {
    const { tracker, ada, sam, pia } = await start();
    const parent = await tracker
      .as(ada)
      .createIssue({ title: "Gift cards", body: "", status: "blocked" });

    const design = await tracker.as(ada).createIssue({
      title: "Design the gift card page",
      body: "",
      status: "review",
      assignee: sam.id,
    });

    await office!.parts.intake.pollOnce();
    clock.advance(1_000);
    await tracker
      .as(pia)
      .comment(
        design.key,
        `@ada-admin please confirm that revision; then I split ${parent.key} into build tickets.`,
      );

    clock.advance(1_000);
    await tracker.as(sam).transition(design.key, "done");
    await office!.parts.intake.pollOnce();
    expect(decided(await commentTrace(design.key))).toEqual(["drop"]);

    // A teammate's mention on the closed ticket wakes no one.
    clock.advance(1_000);
    await tracker.as(sam).comment(design.key, "@pia the parent can now be split.");
    await office!.parts.intake.pollOnce();
    expect(decided(await commentTrace(design.key, 2))).toEqual(["drop"]);

    // The human's answer is for pia, who asked: she is woken on it, though the ticket is closed and hers is another.
    clock.advance(1_000);
    await tracker.as(ada).comment(design.key, "All good, let's build with this version.");
    await office!.parts.intake.pollOnce();
    const answer = await commentTrace(design.key, 3);
    expect(decided(answer)).toEqual(["wake pia (ticket_comment)"]);
    expect(answer.decisions[0]).toMatchObject({
      policy: "ticket_comment_to_waiting_agent",
      subject: { type: "ticket", ref: design.key },
    });

    expect(
      answer.policies.find((p) => p.policy === "ticket_comment_to_waiting_agent"),
    ).toMatchObject({
      proposals: [
        { reason: expect.stringMatching(/^pia waits on .+ on .+: it mentioned them there at /) },
      ],
    });

    expect((await store.listItems({ person: "pia" })).map((i) => [i.kind, i.trigger])).toEqual([
      ["ticket_comment", "human"],
    ]);

    // Her next comment answers nothing pia asked since.
    clock.advance(1_000);
    await tracker.as(ada).comment(design.key, "Thanks!");
    await office!.parts.intake.pollOnce();
    expect(decided(await commentTrace(design.key, 4))).toEqual(["drop"]);
  });

  /**
   * Sam blocks on a ticket and asks the human there; pia, the PM, holds it to unblock it and gives it to the human,
   * asking them too. Sam's agent is connected and idle.
   */
  async function escalate() {
    const env = await start();
    const { tracker, config, ada, sam, pia } = env;
    conn = agent(tracker, config, sam);
    await conn.whenConnected();
    const offers = conn.offers()[Symbol.asyncIterator]();
    const issue = await tracker.as(ada).createIssue({
      title: "Move the team to the new workspace",
      body: "",
      status: "ready",
      assignee: sam.id,
    });

    await office!.parts.intake.pollOnce();
    const first = (await offers.next()).value!.workItem;
    await conn.accept(first.id, { runtime: "claude", level: "mid", model: "sonnet" });
    await until(async () => office!.parts.workState.ticketStatus(issue.key) === "active");
    clock.advance(1_000);
    await tracker.as(sam).comment(issue.key, "@ada-admin which workspace: 1, 2 or 3?");
    await conn.handBack(first.id, { summary: "Needs the workspace.", status: "blocked" });
    await until(async () => office!.parts.workState.assignee(issue.key)?.id === "pia");

    clock.advance(1_000);
    // Her comment comes while she holds the ticket, so it is hers to the human, not one for sam.
    await tracker.as(pia).comment(issue.key, "@ada-admin needs your pick, see sam's comment.");
    await office!.parts.intake.pollOnce();
    await tracker.as(pia).assign(issue.key, ada.id);
    await office!.parts.intake.pollOnce();
    return { ...env, issue, offers };
  }

  it("gives a human's answer to the blocked agent straight back to it: one round, no PM, no relay", async () => {
    const { tracker, ada, sam, issue } = await escalate();
    const piaItems = (await store.listItems({ person: "pia" })).map((i) => i.id);
    const samItems = (await store.listItems({ person: "sam" })).map((i) => i.id);
    const comments = (await tracker.listComments(issue.key)).length;

    clock.advance(1_000);
    await tracker
      .as(ada)
      .comment(issue.key, "Hey @sam, yes, we need to move the team to the new workspace");

    await office!.parts.intake.pollOnce();
    const answer = await commentTrace(issue.key, 3);
    expect(decided(answer)).toEqual(["drop", "drop", "drop", "act", "wake sam (unblocked)"]);
    expect(answer.decisions.at(-1)).toMatchObject({ policy: "answer_to_blocked_agent" });

    // Sam's process gives itself the ticket, still blocked; the tracker's echo of it wakes no one.
    await until(async () => (await tracker.getIssue(issue.key)).assignee?.id === sam.id);
    await office!.parts.intake.pollOnce();
    const echo = (await traces()).find(
      (t) => t.event.data["echo"] === `${answer.event.id}:answer_to_blocked_agent`,
    )!;

    expect(echo.event).toMatchObject({ type: "ticket.assigned", actor: { id: "sam" } });
    expect(echo.decisions.filter((d) => d.type === "wake")).toEqual([]);

    // One round for sam, none for pia, and nobody restates the answer on the ticket.
    const woken = (await store.listItems({ person: "sam" })).filter(
      (i) => !samItems.includes(i.id),
    );

    expect(woken.map((i) => [i.kind, i.trigger])).toEqual([["unblocked", "human"]]);
    expect((await store.listItems({ person: "pia" })).map((i) => i.id)).toEqual(piaItems);
    expect(await tracker.listComments(issue.key)).toHaveLength(comments + 1);
    expect(await tracker.getIssue(issue.key)).toMatchObject({
      status: { canonical: "blocked" },
      assignee: { id: sam.id },
    });
  });

  it("gives the answer to the agent after the PM escalated it, also after a retry it blocked again", async () => {
    const { tracker, config, ada, sam, pia } = await start();
    conn = agent(tracker, config, sam);
    await conn.whenConnected();
    const samOffers = conn.offers()[Symbol.asyncIterator]();
    const issue = await tracker.as(ada).createIssue({
      title: "Move the team to the new workspace",
      body: "",
      status: "ready",
      assignee: sam.id,
    });

    const piaConn = agent(tracker, config, pia, createFakeChat({ now: clock.now }), "pia");
    await piaConn.whenConnected();
    const piaOffers = piaConn.offers()[Symbol.asyncIterator]();
    const work = async (offers: typeof samOffers, by: OfficeConnection) => {
      const item = (await offers.next()).value!.workItem;
      await by.accept(item.id, { runtime: "claude", level: "mid", model: "sonnet" });
      return item;
    };

    // Sam blocks; pia, the PM, cannot unblock it and escalates: the office gives the ticket to ada.
    const blockAndEscalate = async () => {
      const round = await work(samOffers, conn!);
      await until(async () => office!.parts.workState.ticketStatus(issue.key) === "active");
      clock.advance(1_000);
      await tracker.as(sam).transition(issue.key, "blocked");
      await conn!.handBack(round.id, { summary: "Needs the workspace.", status: "blocked" });
      const unblock = await work(piaOffers, piaConn);
      expect(unblock.kind).toBe("unblock");
      await piaConn.handBack(unblock.id, { summary: "Only ada knows.", status: "blocked" });
      await until(async () => (await tracker.getIssue(issue.key)).assignee?.id === ada.id);
      await office!.parts.intake.pollOnce();
    };

    try {
      await office!.parts.intake.pollOnce();
      await blockAndEscalate();
      // Ada gives the ticket to sam again; he is still blocked, and the PM escalates it again.
      clock.advance(1_000);
      await tracker.as(ada).assign(issue.key, sam.id);
      await office!.parts.intake.pollOnce();
      await blockAndEscalate();

      const piaItems = (await store.listItems({ person: "pia" })).map((i) => i.id);
      clock.advance(1_000);
      await tracker.as(ada).comment(issue.key, "@sam use workspace 2.");
      await office!.parts.intake.pollOnce();
      const answer = (await traces()).find(
        (t) =>
          t.event.type === "ticket.commented" && t.event.data["body"] === "@sam use workspace 2.",
      )!;

      expect(decided(answer).filter((d) => d !== "drop")).toEqual(["act", "wake sam (unblocked)"]);
      const unblocked = await work(samOffers, conn);
      expect(unblocked.kind).toBe("unblocked");
      expect((await store.listItems({ person: "pia" })).map((i) => i.id)).toEqual(piaItems);
      expect(await tracker.getIssue(issue.key)).toMatchObject({
        status: { canonical: "blocked" },
        assignee: { id: sam.id },
      });
    } finally {
      await piaConn.stop();
    }
  });

  /**
   * The assignment's round for sam on a ticket, queued before his round that blocks it (a comment's), still waits behind
   * a round on another ticket when pia gives the blocked ticket to the human. Sam then finishes that other round.
   */
  async function queuedBeforeEscalation(touch?: (item: string) => Promise<void>) {
    const { tracker, config, ada, sam, pia } = await start();
    conn = agent(tracker, config, sam);
    await conn.whenConnected();
    const offers = conn.offers()[Symbol.asyncIterator]();
    const accept = async () => {
      const item = (await offers.next()).value!.workItem;
      await conn!.accept(item.id, { runtime: "claude", level: "mid", model: "sonnet" });
      return item;
    };

    const give = async (title: string) => {
      const created = await tracker
        .as(ada)
        .createIssue({ title, body: "", status: "ready", assignee: sam.id });

      await office!.parts.intake.pollOnce();
      return created;
    };

    await give("Rename the billing page");
    const busy = await accept();
    const issue = await give("Move the team to the new workspace");
    clock.advance(1_000);
    await tracker.as(ada).comment(issue.key, "Also keep the old workspace read-only.");
    await office!.parts.intake.pollOnce();
    await give("Archive the old invoices");
    // Sam answers the comment first; the assignment's round waits last, as the PM's relay queued it on the acme team.
    const queued = await store.listItems({ person: "sam", status: "queued" });
    const assigned = queued.find((i) => i.kind === "assigned" && i.subject?.ref === issue.key)!;
    await office!.parts.scheduler.move(assigned.id, { last: true });

    await conn.handBack(busy.id, { summary: "Renamed it.", status: "done", toReview: ["x"] });
    const blocking = await accept();
    expect(blocking.subject).toEqual({ type: "ticket", ref: issue.key });
    await conn.handBack(blocking.id, { summary: "Needs the workspace.", status: "blocked" });
    await until(async () => office!.parts.workState.assignee(issue.key)?.id === "pia");
    const other = await accept();

    clock.advance(1_000);
    await tracker.as(pia).assign(issue.key, ada.id);
    await office!.parts.intake.pollOnce();
    await touch?.(assigned.id);
    await conn.handBack(other.id, { summary: "Archived them.", status: "done", toReview: ["x"] });
    return { tracker, ada, issue, assigned, offers };
  }

  it("drops a round queued before its ticket went to the human, with nothing new since: it never takes it back", async () => {
    const { tracker, ada, issue, assigned } = await queuedBeforeEscalation();
    await until(async () => (await store.getItem(assigned.id))?.status === "canceled");
    const journal = (await store.readJournal(assigned.id)).map((j) => j.text);
    expect(journal).toContainEqual(
      expect.stringMatching(
        new RegExp(`^Dropped as superseded: ${issue.key} was handed back as blocked at `),
      ),
    );

    expect(await tracker.getIssue(issue.key)).toMatchObject({
      status: { canonical: "blocked" },
      assignee: { id: ada.id },
    });
  });

  it("runs such a round when something new came for it, and its start leaves the ticket with the human", async () => {
    const { tracker, ada, issue, assigned, offers } = await queuedBeforeEscalation(async (id) => {
      clock.advance(1_000);
      await store.upsertSubject(ITEM_WOKEN_SUBJECT, id, { at: clock.now().toISOString() });
    });

    const offered = (await offers.next()).value!.workItem;
    expect(offered.id).toBe(assigned.id);
    await conn!.accept(offered.id, { runtime: "claude", level: "mid", model: "sonnet" });
    const begun = async () =>
      (await traces()).find(
        (t) => t.event.type === "agent.started" && t.event.data["workItem"] === assigned.id,
      );

    await until(async () => (await begun()) !== undefined);
    expect((await begun())!.decisions).toMatchObject([
      {
        type: "drop",
        policy: "start_marks_active",
        reason: expect.stringMatching(/the start leaves it with them$/),
      },
    ]);

    expect(await tracker.getIssue(issue.key)).toMatchObject({
      status: { canonical: "blocked" },
      assignee: { id: ada.id },
    });
  });

  it("bounds two agents that keep mentioning each other with the loop guard", async () => {
    const { tracker, ada, sam, pia } = await start();
    const issue = await tracker.as(ada).createIssue({
      title: "Fold into the device work",
      body: "",
      status: "ready",
    });

    await office!.parts.intake.pollOnce();
    const scheduler = office!.parts.scheduler;
    const turns: string[] = [];
    for (let i = 0; i < 40; i++) {
      const [from, to] = i % 2 === 0 ? [sam, "pia"] : [pia, "sam"];
      await tracker.as(from).comment(issue.key, `@${to} over to you`);
      await office!.parts.intake.pollOnce();
      const queued = async () =>
        (await store.listItems({ person: to })).find((w) => w.status === "queued");

      await until(async () => (await queued()) !== undefined);
      const item = await queued();
      if (!item) {
        turns.push(`${to}: not woken`);
        break;
      }

      const started = await scheduler.markActive(item.id);
      if (!started.started) {
        turns.push(`${to}: ${started.reason}`);
        break;
      }

      turns.push(`${to}: ran`);
      await scheduler.finish(item.id, { outcome: "ok" });
      clock.advance(60_000);
    }

    // Each agent ran its 12 agent-triggered rounds on the ticket in the hour (the team's default limit), across one
    // work item per wake; the next wake is blocked until a human unblocks it.
    expect(turns.filter((t) => t === "pia: ran")).toHaveLength(12);
    expect(turns.filter((t) => t === "sam: ran")).toHaveLength(12);
    expect(turns.at(-1)).toBe("pia: loop_guard");
    const blocked = (await store.listItems({ person: "pia" })).find((w) => w.status === "blocked")!;
    expect((await store.readJournal(blocked.id)).at(-1)?.text).toMatch(/Blocked: Loop guard/);
  });

  it("bounds a pull request whose every new head fails with the loop guard", async () => {
    const { vcs } = await start();
    const repo = { host: "git.acme.example", owner: "acme-example", name: "shop" };
    const pr = await vcs.seed.pullRequest(repo, {
      author: { login: "acme-sam[bot]", kind: "agent" },
      title: "Add search",
    });

    await office!.parts.intake.pollOnce();
    const scheduler = office!.parts.scheduler;
    const turns: string[] = [];
    for (let i = 0; i < 20; i++) {
      // Each push fails before a rescan sees its checks pending: every head is a failure of its own.
      const pushed = await vcs.seed.push(repo, pr.number, "acme-sam[bot]");
      await vcs.seed.check(repo, pushed.head.sha, { name: "build", status: "failure" });
      await office!.parts.workState.rescan();
      const queued = async () =>
        (await store.listItems({ person: "sam" })).find((w) => w.status === "queued");

      await until(async () => (await queued()) !== undefined);
      const item = await queued();
      if (!item) {
        turns.push("not woken");
        break;
      }

      const started = await scheduler.markActive(item.id);
      if (!started.started) {
        turns.push(started.reason);
        break;
      }

      turns.push(item.kind);
      await scheduler.finish(item.id, { outcome: "ok" });
      clock.advance(60_000);
    }

    // One ci_failed round per failing head, on one pull request: the team's default limit of 12 in the hour holds.
    expect(turns.filter((t) => t === "ci_failed")).toHaveLength(12);
    expect(turns.at(-1)).toBe("loop_guard");
  });
});
