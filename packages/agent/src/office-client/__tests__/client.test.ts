import { PROTOCOL_VERSION } from "@outstaff/protocol";
import { beforeEach, describe, expect, it } from "vitest";
import { createOfficeConnection } from "#/office-client/client.js";
import type {
  ManualClientClock,
  OfficeConnection,
  OfficeConnectionOptions,
} from "#/office-client/types.js";
import { FakeSocket, createManualClock } from "./testing.js";

describe("office connection", () => {
  let clock: ManualClientClock;
  let sockets: FakeSocket[];
  let conn: OfficeConnection;

  const make = (
    extra: Partial<Pick<OfficeConnectionOptions, "random" | "requestTimeoutMs" | "start">> = {},
  ) => {
    conn = createOfficeConnection({
      url: "ws://office.test/agent",
      person: "ada",
      token: "t",
      agentVersion: "1.2.3",
      clock,
      random: () => 1,
      socket: () => {
        const s = new FakeSocket();
        sockets.push(s);
        return s;
      },
      ...extra,
    });
  };

  const current = () => sockets.at(-1) as FakeSocket;
  const flush = () => new Promise((resolve) => setImmediate(resolve));
  const connectUp = async (opts?: Parameters<FakeSocket["welcome"]>[0]) => {
    conn.start();
    current().open();
    current().welcome(opts);
    await conn.whenConnected();
  };

  beforeEach(() => {
    clock = createManualClock();
    sockets = [];
    make();
  });

  it("says hello and becomes connected on welcome", async () => {
    conn.start();
    expect(conn.state()).toBe("connecting");
    current().open();
    expect(current().sent[0]).toMatchObject({
      type: "hello",
      payload: {
        person: "ada",
        token: "t",
        protocolVersion: PROTOCOL_VERSION,
        agentVersion: "1.2.3",
        running: [],
      },
    });

    current().welcome();
    await conn.whenConnected();
    expect(conn.state()).toBe("connected");
  });

  it("says in its hello how the agent's process started", async () => {
    const start = { at: "2030-01-01T10:00:00.000Z", deployment: "d1" };
    make({ start });
    conn.start();
    current().open();
    expect(current().sentOf("hello")[0]?.payload).toMatchObject({ start });
  });

  it("names its running items in the hello after a reconnect, and stops beating for one the office dropped", async () => {
    await connectUp({ heartbeatMs: 1000 });
    for (const id of ["w1", "w2"]) {
      const accept = conn.accept(id, { runtime: "claude", level: "senior", model: "opus" });
      current().reply(current().last(), "ack");
      await accept;
    }

    current().drop();
    clock.advance(1000);
    current().open();
    expect(current().sentOf("hello")[0]?.payload).toMatchObject({ running: ["w1", "w2"] });
    current().welcome({ heartbeatMs: 1000, resume: ["w2"] });
    await conn.whenConnected();
    clock.advance(1000);
    expect(
      current()
        .sentOf("heartbeat")
        .map((m) => m.payload),
    ).toEqual([{ workItemId: "w2" }]);
  });

  it("hands the reports queued for the agent to the handler, also when they came before it was set", async () => {
    const report = {
      id: "w1:blocked:1",
      workItemId: "w1",
      kind: "blocked" as const,
      text: "Need the staging key.",
      direct: "U1",
      links: [],
    };

    await connectUp({ reports: [report] });
    const seen: unknown[] = [];
    conn.onReports?.((r) => seen.push(r));
    expect(seen).toEqual([[report]]);

    // The next connection brings what was queued since; nothing is repeated by the client.
    current().terminate();
    clock.advance(30_000);
    current().open();
    current().welcome({ reports: [{ ...report, id: "w2:blocked:1", workItemId: "w2" }] });
    expect(seen).toEqual([[report], [{ ...report, id: "w2:blocked:1", workItemId: "w2" }]]);

    // The office also pushes them while the connection is up.
    current().receive({
      id: "o9",
      type: "reports",
      payload: { reports: [{ ...report, id: "w3:blocked:1", workItemId: "w3" }] },
    });

    expect(seen).toHaveLength(3);

    // And the client confirms one it posted.
    const done = conn.reportPosted("w1", "w1:blocked:1");
    const sent = current().sent.at(-1)!;
    expect(sent).toMatchObject({
      type: "report_posted",
      payload: { workItemId: "w1", id: "w1:blocked:1" },
    });

    current().reply(sent, "ack");
    await done;
  });

  it("hands the acts for the agent to the handler, also when they came before it was set, and answers them", async () => {
    const act = (id: string) => ({
      id,
      ops: [{ op: "move" as const, ticket: "ACME-1", to: "review" as const }],
    });

    await connectUp({ acts: [act("e1:p")] });
    const seen: unknown[] = [];
    conn.onActs((a) => seen.push(a));
    expect(seen).toEqual([[act("e1:p")]]);

    // The office sends new ones while the connection is up, and a welcome without any brings none.
    current().receive({ id: "o9", type: "act", payload: act("e2:p") });
    current().terminate();
    clock.advance(30_000);
    current().open();
    current().welcome();
    expect(seen).toEqual([[act("e1:p")], [act("e2:p")]]);

    const done = conn.actResult({ id: "e1:p", ok: true, results: ["moved ACME-1 to review"] });
    const sent = current().sent.at(-1)!;
    expect(sent).toMatchObject({
      type: "act_result",
      payload: { id: "e1:p", ok: true, results: ["moved ACME-1 to review"] },
    });

    current().reply(sent, "ack");
    await done;
  });

  it("keeps the team of the last welcome and reports a changed one after a reconnect", async () => {
    expect(conn.teamConfig()).toBeUndefined();
    await connectUp({ team: { team: { name: "acme" } } });
    expect(conn.teamConfig()).toEqual({ team: { name: "acme" } });
    const changes: unknown[] = [];
    conn.onTeamConfigChange((t) => changes.push(t));

    // The same team again is no change.
    current().terminate();
    clock.advance(30_000);
    current().open();
    current().welcome({ team: { team: { name: "acme" } } });
    expect(changes).toEqual([]);

    current().terminate();
    clock.advance(30_000);
    current().open();
    current().welcome({ team: { team: { name: "acme", product: "Shop" } } });
    expect(changes).toEqual([{ team: { name: "acme", product: "Shop" } }]);
    expect(conn.teamConfig()).toEqual({ team: { name: "acme", product: "Shop" } });
  });

  it("holds a team change that came before the handler was set", async () => {
    await connectUp({ team: { team: { name: "acme" } } });
    current().terminate();
    clock.advance(30_000);
    current().open();
    current().welcome({ team: { team: { name: "acme-next" } } });

    const changes: unknown[] = [];
    conn.onTeamConfigChange((t) => changes.push(t));
    conn.onTeamConfigChange((t) => changes.push(t));
    expect(changes).toEqual([{ team: { name: "acme-next" } }]);
  });

  it("reconnects with exponential backoff, capped, and resets after a welcome", async () => {
    conn.start();
    const delays: number[] = [];
    for (let i = 0; i < 7; i++) {
      const before = sockets.length;
      current().drop();
      expect(conn.state()).toBe("backoff");
      let waited = 0;
      while (sockets.length === before) {
        clock.advance(100);
        waited += 100;
      }

      delays.push(waited);
    }

    expect(delays).toEqual([1000, 2000, 4000, 8000, 16000, 30000, 30000]);

    current().open();
    current().welcome();
    await conn.whenConnected();
    const before = sockets.length;
    current().drop();
    clock.advance(1000);
    expect(sockets.length).toBe(before + 1);
  });

  it("spreads reconnects with jitter between half and the full delay", () => {
    make({ random: () => 0 });
    conn.start();
    current().drop();
    clock.advance(499);
    expect(sockets).toHaveLength(1);
    clock.advance(1);
    expect(sockets).toHaveLength(2);
  });

  it("does not reconnect after the office refuses it", async () => {
    conn.start();
    current().open();
    const waiting = conn.whenConnected();
    const hello = current().sentOf("hello")[0];
    current().reply(hello!, "error", { code: "auth_failed", message: "Wrong token." });
    current().drop(4401);
    await expect(waiting).rejects.toThrow(/Wrong token/);
    expect(conn.state()).toBe("rejected");
    expect(conn.rejection()).toEqual({ code: "auth_failed", message: "Wrong token." });
    clock.advance(120_000);
    expect(sockets).toHaveLength(1);
  });

  it("stays away when another connection replaced it", async () => {
    await connectUp();
    current().receive({ id: "o9", type: "error", payload: { code: "replaced", message: "x" } });
    current().drop(4409);
    clock.advance(120_000);
    expect(conn.state()).toBe("rejected");
    expect(sockets).toHaveLength(1);
  });

  it("sends heartbeats with the active item and reconnects when the office misses two in a row", async () => {
    await connectUp({ heartbeatMs: 1000 });
    const accept = conn.accept("w1", { runtime: "claude", level: "senior", model: "opus" });
    current().reply(current().last(), "ack");
    await accept;

    clock.advance(1000);
    const beat = current().sentOf("heartbeat")[0];
    expect(beat?.payload).toEqual({ workItemId: "w1" });
    current().reply(beat!, "ack");
    await flush();

    clock.advance(1000);
    expect(current().sentOf("heartbeat")).toHaveLength(2);
    const first = current();
    // The first miss sends another beat at once.
    clock.advance(1000);
    await flush();
    clock.advance(0);
    expect(first.terminated).toBe(false);
    expect(current().sentOf("heartbeat")).toHaveLength(3);
    clock.advance(1000);
    await flush();
    expect(first.terminated).toBe(true);
    clock.advance(1000);
    expect(sockets).toHaveLength(2);
  });

  it("keeps the connection when the office answers a missed heartbeat's retry", async () => {
    await connectUp({ heartbeatMs: 1000 });
    clock.advance(1000);
    clock.advance(1000);
    await flush();
    clock.advance(0);
    const retry = current().sentOf("heartbeat")[1];
    expect(retry).toBeDefined();
    current().reply(retry!, "ack");
    await flush();

    // Back to the normal rhythm: the next miss is a first one again.
    clock.advance(1000);
    clock.advance(1000);
    await flush();
    clock.advance(0);
    expect(current().terminated).toBe(false);
    expect(current().sentOf("heartbeat")).toHaveLength(4);
    expect(sockets).toHaveLength(1);
  });

  it("streams offers and drops a repeat of one nobody has taken", async () => {
    await connectUp();
    const stream = conn.offers()[Symbol.asyncIterator]();
    const first = stream.next();
    current().offer("w1");
    expect((await first).value?.workItem.id).toBe("w1");

    current().offer("w2");
    current().offer("w2");
    current().offer("w3");
    expect((await stream.next()).value?.workItem.id).toBe("w2");
    expect((await stream.next()).value?.workItem.id).toBe("w3");

    // After it was taken, a redelivery after reconnect is handed out again.
    current().offer("w2");
    expect((await stream.next()).value?.workItem.id).toBe("w2");
    await conn.stop();
    expect((await stream.next()).done).toBe(true);
  });

  it("answers an office ping", async () => {
    await connectUp();
    current().receive({ id: "p1", type: "ping", payload: {} });
    expect(current().last()).toMatchObject({ type: "pong", replyTo: "p1" });
  });

  describe("requests", () => {
    it("maps chat messages, reports, placement and current work onto the protocol", async () => {
      await connectUp();
      const message = conn.chatMessage({
        messageId: "m1",
        at: "2026-01-01T00:00:00.000Z",
        channel: "D1",
        text: "hi",
        author: { id: "U1" },
        direct: true,
        participant: true,
      });

      expect(current().last()).toMatchObject({
        type: "chat_message",
        payload: { messageId: "m1" },
      });

      const result = { repeated: false };

      current().reply(current().last(), "chat_message_result", result);
      expect(await message).toEqual(result);

      const report = conn.chatReport("c1", "result");
      expect(current().last()).toMatchObject({
        type: "chat_report",
        payload: { workItemId: "c1", kind: "result" },
      });

      current().reply(current().last(), "chat_report_result", { post: true, links: [] });
      expect(await report).toEqual({ post: true, links: [] });

      const place = conn.place("c1", { position: "after", relativeTo: "w2" });
      expect(current().last()).toMatchObject({
        type: "work_place",
        payload: { workItemId: "c1", position: "after", relativeTo: "w2" },
      });

      current().reply(current().last(), "work_move_result", {
        item: { id: "c1", title: "hi", status: "queued" },
      });

      expect(await place).toEqual({ id: "c1", title: "hi", status: "queued" });

      const work = conn.currentWork();
      current().reply(current().last(), "current_work_result", { text: "Ticket ACME-1" });
      expect(await work).toBe("Ticket ACME-1");

      const draft = { headRef: "feat/x", title: "ACME-1: x", body: "Closes ACME-1" };
      const prs = conn.ticketPrs(draft);
      expect(current().last()).toMatchObject({ type: "ticket_prs", payload: draft });
      const found = {
        ticket: "ACME-1",
        prs: [
          {
            ref: "acme/app#4",
            number: 4,
            title: "ACME-1: x",
            state: "merged" as const,
            authorKind: "agent" as const,
          },
        ],
      };

      current().reply(current().last(), "ticket_prs_result", found);
      expect(await prs).toEqual(found);

      const listing = conn.prList({ state: "open", limit: 5 });
      expect(current().last()).toMatchObject({
        type: "pr_list",
        payload: { state: "open", limit: 5 },
      });

      current().reply(current().last(), "pr_list_result", { prs: [], more: 0 });
      expect(await listing).toEqual({ prs: [], more: 0 });

      const usage = conn.ticketUsage("ACME-1");
      expect(current().last()).toMatchObject({
        type: "ticket_usage",
        payload: { ticket: "ACME-1" },
      });

      const none = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0 };
      const totals = { ...none, tokens: 0, costUsd: 0, runs: 0 };
      const answer = {
        ticket: "ACME-1",
        own: totals,
        total: totals,
        subTickets: [],
        byPerson: [],
        byModel: [],
        byKind: [],
      };

      current().reply(current().last(), "ticket_usage_result", answer);
      expect(await usage).toEqual(answer);
    });

    it("maps ask, work and team onto the protocol", async () => {
      await connectUp();
      const ask = conn.ask({ to: "noor", question: "Ok?", workItemId: "w1" });
      const req = current().last();
      expect(req).toMatchObject({
        type: "ask",
        payload: { to: "noor", question: "Ok?", workItemId: "w1" },
      });

      current().reply(req, "ask_result", {
        id: "q1",
        to: "noor",
        status: "answered",
        answer: "Yes",
      });

      expect(await ask).toEqual({ id: "q1", to: "noor", status: "answered", answer: "Yes" });

      const work = conn.work({});
      current().reply(current().last(), "work_list_result", {
        items: [{ id: "w1", title: "T", status: "active" }],
      });

      expect(await work).toEqual([{ id: "w1", title: "T", status: "active" }]);

      const status = conn.workStatus(["w1", "w2", "w3"]);
      expect(current().last()).toMatchObject({
        type: "work_status",
        payload: { workItemIds: ["w1", "w2", "w3"] },
      });

      const states = [
        { workItemId: "w1", state: "active" },
        { workItemId: "w2", state: "not_yours" },
        { workItemId: "w3", state: "unknown" },
      ];

      current().reply(current().last(), "work_status_result", { items: states });
      expect(await status).toEqual(states);

      const team = conn.team();
      expect(current().last().type).toBe("roster");
      current().reply(current().last(), "roster_result", { members: [] });
      expect(await team).toEqual({ members: [], humans: [] });
    });

    it("turns error replies into port errors", async () => {
      await connectUp();
      const p = conn.accept("nope", { runtime: "claude", level: "mid", model: "sonnet" });
      current().reply(current().last(), "error", {
        code: "unknown_item",
        message: "No such item.",
      });

      await expect(p).rejects.toMatchObject({ code: "not_found", message: "No such item." });
    });

    it("waits for a reconnect, and fails pending requests when the connection drops", async () => {
      await connectUp();
      const lost = conn.team();
      current().drop();
      await expect(lost).rejects.toMatchObject({ code: "unavailable" });

      const later = conn.team();
      clock.advance(1000);
      current().open();
      current().welcome();
      await flush();
      expect(current().last().type).toBe("roster");
      current().reply(current().last(), "roster_result", { members: [] });
      expect(await later).toEqual({ members: [], humans: [] });
    });

    it("sends a hand-back, a failure and an act's answer once more on the next connection when the first was lost", async () => {
      await connectUp();
      const handBack = conn.handBack("w1", { summary: "Done", status: "done" });
      const fail = conn.fail("w2", "broke");
      const act = conn.actResult({ id: "a1", ok: true, results: [] });
      const roster = conn.team();
      current().drop();
      await expect(roster).rejects.toMatchObject({ code: "unavailable" });

      clock.advance(1000);
      current().open();
      current().welcome();
      await flush();
      const again = current().sent.filter((m) => m.type !== "hello");
      expect(again.map((m) => m.type)).toEqual(["handback", "fail", "act_result"]);
      for (const m of again) {
        current().reply(m, "ack");
      }

      await Promise.all([handBack, fail, act]);

      // Only once: a second loss gives up.
      const twice = conn.handBack("w3", { summary: "Done", status: "done" });
      current().drop();
      clock.advance(1000);
      current().open();
      current().welcome();
      await flush();
      current().drop();
      await expect(twice).rejects.toMatchObject({ code: "unavailable" });
    });

    it("takes or gives back an offer only while connected", async () => {
      await connectUp();
      current().drop();
      await expect(
        conn.accept("w1", { runtime: "claude", level: "senior", model: "opus" }),
      ).rejects.toThrow(/Not connected/);

      await expect(conn.decline("w1", "busy")).rejects.toThrow(/Not connected/);
    });

    it("times out when nobody answers or the office is unreachable", async () => {
      make({ requestTimeoutMs: 500 });
      await connectUp();
      const silent = conn.team();
      clock.advance(500);
      await expect(silent).rejects.toThrow(/did not answer roster/);

      current().drop();
      const unreachable = conn.team();
      clock.advance(500);
      await expect(unreachable).rejects.toThrow(/Could not reach/);
    });

    it("refuses when stopped", async () => {
      await connectUp();
      await conn.stop();
      expect(conn.state()).toBe("stopped");
      await expect(conn.team()).rejects.toMatchObject({ code: "unavailable" });
      clock.advance(60_000);
      expect(sockets).toHaveLength(1);
    });
  });

  it("hands back with default links and clears the active item", async () => {
    await connectUp();
    const p = conn.handBack("w1", { summary: "Done", status: "done" });
    expect(current().last()).toMatchObject({
      type: "handback",
      payload: { workItemId: "w1", summary: "Done", status: "done", links: [] },
    });

    current().reply(current().last(), "ack");
    await p;
  });
});
