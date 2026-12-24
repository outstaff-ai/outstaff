import { silentLogger, type WorkflowEvent } from "@outstaff/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CHAT_ORIGIN_SUBJECT } from "#/chat/origin.js";
import { createHandedBack } from "#/office-handback.js";
import { openStore } from "#/store/open.js";
import type { Store } from "#/store/types.js";
import type { WorkState } from "#/workstate/types.js";

describe("the hand-back of an item", () => {
  let store: Store;
  let judged: WorkflowEvent[];
  let refreshed: string[];

  beforeEach(async () => {
    store = await openStore("sqlite::memory:");
    judged = [];
    refreshed = [];
  });

  afterEach(async () => {
    await store.close();
  });

  const handedBack = () =>
    createHandedBack({
      store,
      workState: {
        refreshWorkers: async () => {},
        refreshTicket: async (key: string) => void refreshed.push(key),
        refreshPrsOf: async () => {},
        prsOfTicket: () => [],
      } as unknown as WorkState,
      judge: async (event) => void judged.push(event),
      log: silentLogger,
    });

  const done = async (o: { subject?: { type: string; ref: string }; kind?: string } = {}) => {
    const w = await store.enqueue({
      person: "sam",
      kind: o.kind ?? "assigned",
      title: "t",
      trigger: "human",
      subject: o.subject ?? { type: "ticket", ref: "ACME-1" },
    });

    return store.updateItem(w.id, { status: "done" });
  };

  const base = (workItem: string, kind = "assigned") => ({
    workItem,
    kind,
    status: "done",
    summary: "Built it.",
    created: [],
    opened: [],
  });

  const fromChat = (id: string, requester: string) =>
    store.upsertSubject(CHAT_ORIGIN_SUBJECT, id, {
      channel: "C1",
      thread: "T1",
      requester: { id: requester },
      claimed: [],
    });

  it("names the chat members of the threads the round's own result goes to", async () => {
    const plain = await done();
    await handedBack()(plain, { summary: "Built it.", status: "done" });
    const filed = await done();
    await fromChat(filed.id, "U0ADA");
    await handedBack()(filed, { summary: "Built it.", status: "done" });
    expect(judged.map((e) => e.data)).toEqual([
      { ...base(plain.id) },
      { ...base(filed.id), chat: ["U0ADA"] },
    ]);
  });

  it("carries the round's lesson check, so the trace shows it", async () => {
    const item = await done({ kind: "review_feedback" });
    const lesson = { from: ["ada-admin"], refused: true, kept: "nothing" as const };
    await handedBack()(item, { summary: "Built it.", status: "done", lesson });
    expect(judged.at(-1)?.data).toEqual({ ...base(item.id, "review_feedback"), lesson });
  });

  it("carries the step the agent takes once its pull request merges", async () => {
    const item = await done({ kind: "assigned" });
    const afterMerge = "Open the second pull request.";
    await handedBack()(item, { summary: "Built it.", status: "done", afterMerge });
    expect(judged.at(-1)?.data).toEqual({ ...base(item.id, "assigned"), afterMerge });
  });

  it("gives a later round the ticket as the round found it and the last notice about it", async () => {
    await store.upsertSubject("pr", "pr:9", { ref: { number: 9 }, ticket: "ACME-1" });
    const merge = await done({ kind: "merge", subject: { type: "pr", ref: "pr:9" } });
    await store.upsertSubject("round_start", merge.id, {
      ticket: "ACME-1",
      status: "review",
      assignee: { id: "ada.admin", kind: "human" },
    });

    await store.upsertSubject("handoff_notified", "ACME-1", { human: "ada.admin", prs: {} });
    await handedBack()(merge, { summary: "Built it.", status: "done" });
    expect(judged.at(-1)?.data).toEqual({
      ...base(merge.id, "merge"),
      before: { status: "review", assignee: { id: "ada.admin", kind: "human" } },
      notified: { human: "ada.admin", prs: {} },
    });

    // A round queued before its ticket went to a human, blocked, says its start left the ticket with them.
    const queued = await done({ kind: "assigned", subject: { type: "ticket", ref: "ACME-1" } });
    await store.upsertSubject("round_start", queued.id, {
      ticket: "ACME-1",
      status: "blocked",
      escalated: true,
    });

    await handedBack()(queued, { summary: "Still blocked.", status: "blocked" });
    expect(judged.at(-1)?.data).toMatchObject({
      before: { status: "blocked", escalated: true },
    });

    // Work a human asked for in chat says so: its start took the ticket even in backlog.
    const asked = await done({ kind: "assigned", subject: { type: "ticket", ref: "ACME-1" } });
    await store.upsertSubject("round_start", asked.id, {
      ticket: "ACME-1",
      status: "backlog",
      fromChat: true,
    });

    await handedBack()(asked, { summary: "Nothing to do.", status: "silent" });
    expect(judged.at(-1)?.data).toMatchObject({ before: { status: "backlog", fromChat: true } });
  });

  it("re-reads a ticket attached to the round before judging, without handing it to anyone", async () => {
    // A chat session filed ACME-1 as the round and ACME-2 into it; the round moved both out of ready. The idle pull
    // after the hand-back must see ACME-2 as the tracker has it now, not as the last poll did.
    const round = await done();
    await store.addItemRefs(round.id, [
      { type: "ticket", ref: "ACME-2", role: "attached", source: "work_link" },
    ]);

    await handedBack()(round, { summary: "Built it.", status: "done" });
    expect(refreshed).toEqual(["ACME-1", "ACME-2"]);
    expect(judged.at(-1)?.data).toEqual(base(round.id));
  });

  it("raises agent.escalated for the PM's unblock round that only a human can finish, and nothing else", async () => {
    const pm = { handle: "pia", name: "Pia", role: "pm", level: "mid" };
    const escalated = (team?: Parameters<typeof createHandedBack>[0]["team"]) =>
      createHandedBack({
        store,
        workState: {
          refreshTicket: async (key: string) => void refreshed.push(key),
        } as unknown as WorkState,
        judge: async (event) => void judged.push(event),
        log: silentLogger,
        ...(team ? { team } : {}),
      });

    const w = await store.enqueue({
      person: "pia",
      kind: "unblock",
      title: "t",
      trigger: "agent",
      subject: { type: "ticket", ref: "ACME-1" },
    });

    const item = await store.updateItem(w.id, { status: "done" });
    const result = {
      summary: "Only ada can choose.",
      message: "The plan does not settle this.",
      status: "done" as const,
      escalated: true,
    };

    await escalated({ people: [pm], policies: undefined } as never)(item, result);
    await escalated({
      people: [pm],
      policies: { hand_back: { blocked_notify: "agent" } },
    } as never)(item, result);

    // A done unblock round changes nothing on the ticket: no event.
    await escalated()(item, { summary: "Answered.", status: "done" });
    expect(refreshed).toEqual(["ACME-1", "ACME-1"]);
    expect(judged.map((e) => [e.type, e.subject, e.actor, e.data])).toEqual([
      [
        "agent.escalated",
        { ticket: "ACME-1" },
        { kind: "agent", id: "pia" },
        {
          workItem: item.id,
          kind: "unblock",
          summary: "Only ada can choose.",
          message: "The plan does not settle this.",
        },
      ],
      [
        "agent.escalated",
        { ticket: "ACME-1" },
        { kind: "agent", id: "pia" },
        {
          workItem: item.id,
          kind: "unblock",
          summary: "Only ada can choose.",
          message: "The plan does not settle this.",
          told: true,
        },
      ],
    ]);
  });

  it("escalates the ticket of a pull request the PM's unblock round is on, and hands back one with no ticket", async () => {
    const escalate = createHandedBack({
      store,
      workState: {
        refreshTicket: async (key: string) => void refreshed.push(key),
      } as unknown as WorkState,
      judge: async (event) => void judged.push(event),
      log: silentLogger,
    });

    const result = {
      summary: "Only ada can fix the key.",
      status: "done" as const,
      escalated: true,
    };

    const onPr = async (ref: string) => {
      const w = await store.enqueue({
        person: "pia",
        kind: "unblock",
        title: "t",
        trigger: "agent",
        subject: { type: "pr", ref },
      });

      return store.updateItem(w.id, { status: "done" });
    };

    await store.upsertSubject("pr", "pr:22", { ref: { number: 22 }, ticket: "ACME-58" });
    await escalate(await onPr("pr:22"), result);
    // A pull request with no ticket the office knows: nothing to escalate, and nothing to hand back on either.
    await escalate(await onPr("pr:23"), result);
    const bare = await store.enqueue({
      person: "pia",
      kind: "unblock",
      title: "t",
      trigger: "agent",
    });

    await escalate(await store.updateItem(bare.id, { status: "done" }), result);

    expect(refreshed).toEqual(["ACME-58"]);
    expect(judged.map((e) => [e.type, e.subject])).toEqual([
      ["agent.escalated", { ticket: "ACME-58" }],
    ]);
  });
});
