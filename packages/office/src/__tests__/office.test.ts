import {
  createActMaker,
  createOfficeConnection,
  findVerb,
  runVerb,
  type AgentEnv,
  type OfficeConnection,
} from "@outstaff/agent";
import {
  AdapterRegistry,
  envSecretSource,
  parseTeamConfig,
  silentLogger,
  type PortName,
  type RepoRef,
  type TeamConfig,
} from "@outstaff/core";
import {
  createFakeAdapterRegistry,
  createFakeChat,
  createFakeTracker,
  createFakeVcs,
} from "@outstaff/core/fakes";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { manualClock } from "#/clock.js";
import { createOffice } from "#/office.js";
import type { Office } from "#/office.types.js";
import { openStore, type Store } from "#/store/index.js";

const REPO: RepoRef = { host: "git.acme.example", owner: "acme", name: "app" };
const SAM_LOGIN = "acme-sam[bot]";

function team(): TeamConfig {
  const result = parseTeamConfig({
    version: 2,
    team: { name: "acme" },
    catalog: { version: "1.0.0" },
    humans: [{ name: "Dana", identities: { vcs: "dana", tracker: "u-1", chat: "U-dana" } }],
    repos: [{ name: "app", url: "git.acme.example/acme/app", kind: "primary" }],
    people: [
      {
        handle: "sam",
        name: "Sam",
        role: "developer",
        level: "mid",
        identities: { vcs: SAM_LOGIN, tracker: "u-2" },
      },
      { handle: "mira", name: "Mira", role: "architect", level: "mid" },
    ],
    integrations: {
      chat: { adapter: "fake" },
      vcs: { adapter: "fake" },
      runtime: { adapter: "fake" },
      tracker: { adapter: "fake" },
    },
    // An agent is woken at once: the test's clock is manual.
    pipeline: { wake: { coalesce_seconds: 0 } },
    // A lost run waits a second, well within the connection's heartbeat window.
    scheduler: { lost_runs: { backoff_seconds: [1] } },
  });

  if (!result.ok) {
    throw new Error(JSON.stringify(result.issues));
  }

  return result.config;
}

describe("createOffice", () => {
  const clock = manualClock();
  let office: Office;
  let store: Store;
  let server: { port: number };
  let conns: OfficeConnection[];
  let vcs: ReturnType<typeof createFakeVcs>;
  let tracker: ReturnType<typeof createFakeTracker>;
  let chat: ReturnType<typeof createFakeChat>;

  const connect = (person: string) => {
    const c = createOfficeConnection({
      url: `ws://127.0.0.1:${server.port}/agent`,
      person,
      token: `${person}-token`,
      agentVersion: "test",
      clock,
    });

    // The agent's process makes its acts with its own tracker account: sam is member u-2.
    const own = tracker.as({ id: person === "sam" ? "u-2" : person, name: person, kind: "agent" });
    const acts = createActMaker({
      env: { team: team(), tracker: own },
      office: c,
      log: silentLogger,
    });

    c.onActs((list) => void acts.make(list));
    c.start();
    conns.push(c);
    return c;
  };

  const next = async (c: OfficeConnection) => {
    const r = await c.offers()[Symbol.asyncIterator]().next();
    if (r.done) {
      throw new Error("no offer");
    }

    return r.value;
  };

  const envOf = (c: OfficeConnection, person: string) =>
    ({
      person,
      team: team(),
      log: { debug() {}, info() {}, warn() {}, error() {} },
      office: c,
    }) as unknown as AgentEnv;

  beforeEach(async () => {
    conns = [];
    vcs = createFakeVcs({ now: clock.now });
    tracker = createFakeTracker({
      now: clock.now,
      actor: { id: "u-1", name: "Dana", kind: "human" },
    });

    chat = createFakeChat({ now: clock.now });
    const stock = createFakeAdapterRegistry();
    const instances = { vcs, tracker, chat } as Record<string, unknown>;
    const registry = new AdapterRegistry();
    for (const port of ["vcs", "tracker", "chat"] as PortName[]) {
      registry.register({ ...stock.get(port, "fake")!, create: () => instances[port] as never });
    }

    await tracker.seed.member({ name: "Sam", kind: "agent" });
    await vcs.seed.permission(REPO, "dana", "write");

    store = await openStore("sqlite::memory:", { now: () => clock.now() });
    office = await createOffice({
      team: team(),
      registry,
      secrets: envSecretSource(
        { OUTSTAFF_AGENT_TOKEN_SAM: "sam-token", OUTSTAFF_AGENT_TOKEN_MIRA: "mira-token" },
        "/nonexistent",
      ),
      store,
      clock,
      catalog: {
        roles: { architect: { title: "Architect", summary: "Designs the system." } },
      },
      options: { agentPort: 0, agentHost: "127.0.0.1" },
    });

    await office.start();
    // The first poll only sets the baseline; whatever a test seeds afterwards is new.
    await office.parts.intake.pollOnce();
    server = { port: office.agentPort() };
  });

  afterEach(async () => {
    await Promise.all(conns.map((c) => c.stop()));
    await office.stop();
  });

  it("turns a tracker assignment into work for a connected agent, and a hand-back into a move, with nothing posted to a human", async () => {
    const sam = connect("sam");
    await sam.whenConnected();

    const issue = await tracker.createIssue({
      title: "Search page",
      body: "",
      status: "ready",
      assignee: "u-2",
    });

    await office.parts.intake.pollOnce();

    const offer = await next(sam);
    expect(offer.workItem).toMatchObject({ kind: "assigned", trigger: "human" });
    expect(offer.workItem.subject).toEqual({ type: "ticket", ref: issue.key });
    expect(offer.context.subjects[0]).toMatchObject({ type: "ticket", title: "Search page" });
    expect(offer.context.links[0]!.url).toContain(issue.key);

    await sam.accept(offer.workItem.id, { runtime: "claude", level: "mid", model: "sonnet" });
    await sam.handBack(offer.workItem.id, {
      summary: "Built the search page.",
      links: [{ url: "https://git.acme.example/acme/app/pull/1", title: "PR" }],
      status: "done",
      toReview: ["opened pull request acme/app#1"],
    });

    // Sam's own process made the move, as sam, and the ticket stays with sam.
    await vi.waitFor(async () =>
      expect((await tracker.getIssue(issue.key)).status.canonical).toBe("review"),
    );

    expect((await tracker.getIssue(issue.key)).assignee?.id).toBe("u-2");
    const moved = (await tracker.events()).events.filter((e) => e.type === "moved");
    // Starting the work made the ticket active, the hand-back moved it to review.
    expect(moved.map((e) => [e.data["to"], e.actor.id])).toEqual([
      ["active", "u-2"],
      ["review", "u-2"],
    ]);

    expect(chat.posts).toEqual([]);

    // A retried hand-back is harmless.
    await sam.handBack(offer.workItem.id, { summary: "again", status: "done" });
    expect(chat.posts).toEqual([]);
  });

  it("keeps a ready ticket active on a silent finish while it waits on work in flight, and pulls it no more", async () => {
    const sam = connect("sam");
    await sam.whenConnected();
    const issue = await tracker.createIssue({
      title: "Search page",
      body: "",
      status: "ready",
      assignee: "u-2",
    });

    // Ticket work finishes silently only while it waits on work in flight: here a sub-ticket in review.
    await tracker.createIssue({
      title: "Search index",
      body: "",
      status: "review",
      parent: issue.key,
    });

    await office.parts.intake.pollOnce();
    const offer = await next(sam);
    await sam.accept(offer.workItem.id, { runtime: "claude", level: "mid", model: "sonnet" });
    await vi.waitFor(async () =>
      expect((await tracker.getIssue(issue.key)).status.canonical).toBe("active"),
    );

    await sam.handBack(offer.workItem.id, { summary: "Nothing for me.", status: "silent" });
    expect((await store.getItem(offer.workItem.id))?.status).toBe("done");
    // The start moved it to active, and it stays there: back in ready, the idle pull would only start it again.
    await office.parts.intake.pollOnce();
    expect((await tracker.getIssue(issue.key)).status.canonical).toBe("active");
    const moved = (await tracker.events()).events.filter((e) => e.type === "moved");
    expect(moved.map((e) => e.data["to"])).toEqual(["active"]);
    expect((await tracker.getIssue(issue.key)).assignee?.id).toBe("u-2");
    expect(await store.listItems({ person: "sam", status: "queued" })).toEqual([]);
  });

  it("moves a ticket the agent took back during its round to review on a done hand-back, before the next poll", async () => {
    const sam = connect("sam");
    await sam.whenConnected();
    const issue = await tracker.createIssue({
      title: "Search page",
      body: "",
      status: "ready",
      assignee: "u-2",
    });

    await office.parts.intake.pollOnce();
    const first = await next(sam);
    await sam.accept(first.workItem.id, { runtime: "claude", level: "mid", model: "sonnet" });
    await sam.handBack(first.workItem.id, {
      summary: "Built it.",
      status: "done",
      toReview: ["opened pull request acme/app#1"],
    });

    await vi.waitFor(async () =>
      expect((await tracker.getIssue(issue.key)).status.canonical).toBe("review"),
    );

    // The office has read the ticket in review, still sam's.
    await office.parts.intake.pollOnce();

    // A later round on the ticket: Sam takes it back with its own tracker calls, which the office has not polled yet.
    await office.parts.scheduler.enqueue({
      person: "sam",
      kind: "ticket_comment",
      title: "comment",
      trigger: "human",
      subject: { type: "ticket", ref: issue.key },
    });

    const round = await next(sam);
    await sam.accept(round.workItem.id, { runtime: "claude", level: "mid", model: "sonnet" });
    const self = tracker.as({ id: "u-2", name: "Sam", kind: "agent" });
    await self.assign(issue.key, "u-2");
    await self.transition(issue.key, "active");
    await sam.handBack(round.workItem.id, {
      summary: "Answered.",
      status: "done",
      toReview: ["moved the ticket to review"],
    });

    await vi.waitFor(async () =>
      expect((await tracker.getIssue(issue.key)).status.canonical).toBe("review"),
    );

    expect((await tracker.getIssue(issue.key)).assignee?.id).toBe("u-2");
  });

  it("leaves a ticket in review with the agent after a silent round on a thanks comment", async () => {
    const sam = connect("sam");
    await sam.whenConnected();
    const issue = await tracker.createIssue({
      title: "Search page",
      body: "",
      status: "ready",
      assignee: "u-2",
    });

    await office.parts.intake.pollOnce();
    const first = await next(sam);
    await sam.accept(first.workItem.id, { runtime: "claude", level: "mid", model: "sonnet" });
    await sam.handBack(first.workItem.id, {
      summary: "Built it.",
      status: "done",
      toReview: ["opened pull request acme/app#1"],
    });

    await vi.waitFor(async () =>
      expect((await tracker.getIssue(issue.key)).status.canonical).toBe("review"),
    );

    await office.parts.intake.pollOnce();
    // "Thanks!" on the ticket: the round's start takes the ticket back, active and with sam.
    await office.parts.scheduler.enqueue({
      person: "sam",
      kind: "ticket_comment",
      title: "comment",
      trigger: "human",
      subject: { type: "ticket", ref: issue.key },
    });

    const round = await next(sam);
    await sam.accept(round.workItem.id, { runtime: "claude", level: "mid", model: "sonnet" });
    await vi.waitFor(async () => {
      const now = await tracker.getIssue(issue.key);
      expect([now.status.canonical, now.assignee?.id]).toEqual(["active", "u-2"]);
    });

    // Nothing in it was for sam: the silent finish puts the ticket back as the round found it.
    await sam.handBack(round.workItem.id, { summary: "Nothing for me.", status: "silent" });
    await vi.waitFor(async () => {
      const now = await tracker.getIssue(issue.key);
      expect([now.status.canonical, now.assignee?.id]).toEqual(["review", "u-2"]);
    });
  });

  it("has an idle agent start the ready tickets it assigned to itself: on connect, then after the hand-back", async () => {
    const self = tracker.as({ id: "u-2", name: "Sam", kind: "agent" });
    const own = (title: string) =>
      self.createIssue({ title, body: "", status: "ready", assignee: "u-2" });

    const first = await own("Split: the model");
    clock.advance(1_000);
    const second = await own("Split: the view");
    await office.parts.intake.pollOnce();
    // Sam caused the assignments, so no rule starts them; the idle pull takes the oldest at once.
    expect((await store.listItems({ person: "sam" })).map((i) => i.subject?.ref)).toEqual([
      first.key,
    ]);

    const sam = connect("sam");
    const offer = await next(sam);
    expect(offer.workItem).toMatchObject({
      kind: "assigned",
      trigger: "automation",
      subject: { type: "ticket", ref: first.key },
    });

    await sam.accept(offer.workItem.id, { runtime: "claude", level: "mid", model: "sonnet" });
    await sam.handBack(offer.workItem.id, { summary: "Done.", status: "done" });
    const after = await next(sam);
    expect(after.workItem.subject).toEqual({ type: "ticket", ref: second.key });
  });

  it("has an idle agent start a ready ticket on the scheduler's tick once it is free", async () => {
    // Busy when the ticket arrives, so the event's check pulls nothing.
    const busy = await office.parts.scheduler.enqueue({
      person: "sam",
      kind: "review",
      title: "Review from a teammate",
      trigger: "human",
    });

    const ticket = await tracker
      .as({ id: "u-2", name: "Sam", kind: "agent" })
      .createIssue({ title: "Split: the tests", body: "", status: "ready", assignee: "u-2" });

    await office.parts.intake.pollOnce();
    expect((await store.listItems({ person: "sam" })).map((i) => i.id)).toEqual([busy.id]);

    // Freed without a hand-back: only the tick checks again.
    await office.parts.scheduler.finish(busy.id, { outcome: "canceled", status: "canceled" });
    clock.advance(60_000);
    await vi.waitFor(async () => {
      const items = await store.listItems({ person: "sam", status: "queued" });
      expect(items.map((i) => [i.subject?.ref, i.trigger])).toEqual([[ticket.key, "automation"]]);
    });
  });

  it("wakes the author of a conflicted stacked pull request to rebase it, and leaves the ticket alone", async () => {
    const sam = connect("sam");
    await sam.whenConnected();

    const issue = await tracker.createIssue({ title: "Cart", body: "", status: "active" });
    const a = await vcs.seed.pullRequest(REPO, {
      title: "Base work",
      head: { ref: "feat/a" },
      author: { login: SAM_LOGIN, kind: "agent" },
    });

    const b = await vcs.seed.pullRequest(REPO, {
      title: "Cart on top",
      body: `Closes ${issue.key}`,
      head: { ref: "feat/b" },
      base: { ref: "feat/a" },
      author: { login: SAM_LOGIN, kind: "agent" },
      mergeable: ["clean", "conflicting"],
    });

    await office.parts.intake.pollOnce();
    expect(office.parts.workState.stackedOn(REPO, "feat/a").map((p) => p.ref.number)).toEqual([
      b.number,
    ]);

    await vcs.seed.merge(REPO, a.number, "dana");
    await office.parts.intake.pollOnce();

    const offer = await next(sam);
    expect(offer.workItem).toMatchObject({ kind: "rebase", trigger: "automation" });
    expect(offer.workItem.subject?.type).toBe("pr");
    const journal = offer.context.journal.map((j) => j.text).join("\n");
    expect(journal).toContain(`Your pull request #${b.number} (Cart on top)`);
    expect(journal).toContain("Bring it up to date with `feat/a`");
    expect(offer.context.subjects.map((s) => s.title)).toContain("Cart on top");
    expect(offer.context.subjects[0]).toMatchObject({
      type: "pr",
      headRef: "feat/b",
      baseRef: "feat/a",
      state: "open",
      own: true,
    });

    expect((await tracker.getIssue(issue.key)).assignee).toBeUndefined();
  });

  it("routes a question to the architect and brings the answer back to the asker", async () => {
    const sam = connect("sam");
    const mira = connect("mira");
    await Promise.all([sam.whenConnected(), mira.whenConnected()]);

    await office.parts.scheduler.enqueue({
      person: "sam",
      kind: "ticket",
      title: "Build the cart",
      trigger: "human",
    });

    const own = await next(sam);
    await sam.accept(own.workItem.id, { runtime: "claude", level: "mid", model: "sonnet" });
    const asked = await runVerb(
      findVerb("ask")!,
      envOf(sam, "sam"),
      { to: "architect", question: "Which queue should orders use?" },
      { workItemId: own.workItem.id },
    );

    expect(asked.text).toContain("Asked mira");
    await sam.handBack(own.workItem.id, {
      summary: "Waiting for the architect.",
      status: "waiting",
    });

    const question = await next(mira);
    expect(question.workItem).toMatchObject({ kind: "question", parentId: own.workItem.id });
    const text = question.context.journal.map((j) => j.text).join("\n");
    const id = /ost answer (\S+) "/.exec(text)![1]!;
    await mira.accept(question.workItem.id, { runtime: "claude", level: "mid", model: "sonnet" });
    await runVerb(
      findVerb("question.answer")!,
      envOf(mira, "mira"),
      { question: id, answer: "Use the fast queue." },
      { workItemId: question.workItem.id },
    );

    await mira.handBack(question.workItem.id, { summary: "Answered.", status: "done" });
    const resumed = await next(sam);
    expect(resumed.workItem.id).toBe(own.workItem.id);
    expect(resumed.context.journal.map((j) => j.text).join("\n")).toContain("Use the fast queue.");

    const roster = await runVerb(findVerb("team")!, envOf(sam, "sam"), {}, {});
    expect(roster.text).toContain("Architect");
    expect(roster.text).toContain("Dana");
  });

  it("runs the doctor checks at start and keeps the ones an agent reports", async () => {
    await vi.waitFor(() => expect(office.parts.doctor.lastRun()).toBeDefined());
    const sam = connect("sam");
    await sam.whenConnected();
    await sam.doctorReport([
      { name: "Tool jq installs", status: "fail", detail: "jq@9 does not exist.", fix: "Fix it." },
    ]);

    const health = await office.parts.doctor.health();
    expect(health.checks[0]).toMatchObject({
      scope: "sam",
      name: "Tool jq installs",
      status: "fail",
    });

    expect(health.checks.map((c) => [c.scope, c.name])).toContainEqual([
      "office",
      "OUTSTAFF_AGENT_TOKEN_SAM present",
    ]);

    expect((await office.health()).components["doctor"]).toEqual({
      ok: true,
      detail: `${health.summary.ok} ok, ${health.summary.warn} warn, 1 fail`,
    });
  });

  it("reports health and stops cleanly", async () => {
    const health = await office.health();
    expect(health).toMatchObject({ ok: true, state: "running" });
    expect(Object.keys(health.components).toSorted()).toEqual([
      "doctor",
      "intake",
      "protocol",
      "scheduler",
      "store",
      "workState",
    ]);

    await office.stop();
    await office.stop();
    expect(await office.health()).toMatchObject({ ok: false, state: "stopped" });
  });

  it("holds agent-triggered work above pause_automatic_at while a human chat request still runs", async () => {
    const sam = connect("sam");
    await sam.whenConnected();
    await sam.usage([{ name: "five_hour", utilization: 0.97, resetsAt: "2030-01-01T03:00:00Z" }]);

    await office.parts.scheduler.enqueue({
      person: "sam",
      kind: "review",
      title: "Review from a teammate",
      trigger: "agent",
    });

    await office.parts.scheduler.enqueue({
      person: "sam",
      kind: "chat",
      title: "Quick question from Dana",
      trigger: "human",
    });

    const offer = await next(sam);
    expect(offer.workItem).toMatchObject({ kind: "chat", trigger: "human" });
    await sam.accept(offer.workItem.id, { runtime: "claude", level: "mid", model: "sonnet" });
    await sam.handBack(offer.workItem.id, { summary: "Answered.", status: "done" });

    // The automatic item is still held, and says why.
    const held = (await store.listItems({ person: "sam", status: "queued" }))[0]!;
    expect(held.trigger).toBe("agent");
    expect(await office.parts.scheduler.isPausedFor("sam", held)).toMatchObject({
      code: "usage_pause",
    });

    const roster = await sam.team();
    expect(roster.members.find((m) => m.handle === "sam")?.usage).toEqual({
      window: "five_hour",
      utilization: 0.97,
      resetsAt: "2030-01-01T03:00:00Z",
    });

    expect(roster.members.find((m) => m.handle === "mira")?.usage).toBeUndefined();

    // Lower usage lets it through.
    await sam.usage([{ name: "five_hour", utilization: 0.2 }]);
    expect(await office.parts.scheduler.isPausedFor("sam", held)).toBeNull();
  });

  it("starts no run before the agent accepts, and requeues an offer it did not take when it reconnects", async () => {
    const sam = connect("sam");
    await sam.whenConnected();
    const issue = await tracker.createIssue({
      title: "Search page",
      body: "",
      status: "ready",
      assignee: "u-2",
    });

    await office.parts.intake.pollOnce();
    const offer = await next(sam);
    const id = offer.workItem.id;
    expect((await store.getItem(id))?.status).toBe("active");
    expect(await store.listRuns(id)).toEqual([]);
    await sam.stop();

    const again = connect("sam");
    expect((await next(again)).workItem.id).toBe(id);
    expect(await store.listRuns(id)).toEqual([]);
    expect((await store.readJournal(id)).map((j) => j.text)).toContain(
      "Requeued: the agent reconnected without having taken this offer.",
    );

    // Nothing started: the ticket was not moved to active for the offer nobody took.
    expect((await tracker.events()).events.filter((e) => e.type === "moved")).toEqual([]);

    await again.accept(id, { runtime: "claude", level: "mid", model: "sonnet" });
    await again.accept(id, { runtime: "claude", level: "mid", model: "sonnet" });
    expect(await store.listRuns(id)).toMatchObject([{ finishedAt: null, runtime: "claude" }]);
    await vi.waitFor(async () =>
      expect((await tracker.getIssue(issue.key)).status.canonical).toBe("active"),
    );
  });

  it("requeues an accepted item the agent no longer runs when it reconnects, and offers it again with its session", async () => {
    const sam = connect("sam");
    await sam.whenConnected();
    await office.parts.scheduler.enqueue({
      person: "sam",
      kind: "ticket",
      title: "Task",
      trigger: "human",
    });

    const offer = await next(sam);
    const id = offer.workItem.id;
    await sam.accept(id, { runtime: "claude", level: "mid", model: "sonnet" });
    await sam.session(id, "sess-1");
    await sam.stop();

    // A lost run waits out its backoff (scheduler.lost_runs) before it is offered again.
    const again = connect("sam");
    await again.whenConnected();
    await vi.waitFor(async () => expect((await store.getItem(id))?.status).toBe("queued"));
    expect(await store.listRuns(id)).toMatchObject([
      {
        outcome: "abandoned",
        error: "the agent reconnected without this item running, so its run was abandoned.",
      },
    ]);

    // The scheduler's next tick releases it, and the agent hears of it.
    expect(await office.parts.scheduler.next("sam")).toBeNull();
    clock.advance(1_000);
    const { released } = await office.parts.scheduler.tick();
    expect(released.map((i) => i.id)).toEqual([id]);
    office.parts.server.notify("sam");
    const offered = await next(again);
    expect(offered.workItem.id).toBe(id);
    expect(offered.sessionId).toBe("sess-1");
  });

  it("keeps the session of an item and offers it again after the agent drops the item", async () => {
    const sam = connect("sam");
    await sam.whenConnected();
    await office.parts.scheduler.enqueue({
      person: "sam",
      kind: "ticket",
      title: "Task",
      trigger: "human",
    });

    const offer = await next(sam);
    await sam.accept(offer.workItem.id, { runtime: "claude", level: "mid", model: "sonnet" });
    await sam.session(offer.workItem.id, "sess-1");
    const before = await office.parts.scheduler.next("sam");
    expect(before).toBeNull();
    const attempts = (await store.getItem(offer.workItem.id))!.attempts;
    await sam.decline(offer.workItem.id, "agent restarted");

    const again = await next(sam);
    expect(again.workItem.id).toBe(offer.workItem.id);
    expect(again.sessionId).toBe("sess-1");
    expect(again.context.journal.map((j) => j.text).join("\n")).toContain("agent restarted");
    expect((await store.getItem(offer.workItem.id))!.attempts).toBe(attempts);
  });
});

describe("createOffice configuration", () => {
  it("says which adapter is missing", async () => {
    await expect(
      createOffice({
        team: team(),
        registry: new AdapterRegistry(),
        secrets: envSecretSource({}, "/nonexistent"),
        store: await openStore("sqlite::memory:"),
        clock: manualClock(),
      }),
    ).rejects.toThrow('needs the vcs adapter "fake"');
  });
});
