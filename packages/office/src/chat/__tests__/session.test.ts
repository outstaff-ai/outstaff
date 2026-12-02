import { afterEach, describe, expect, it } from "vitest";
import { appendChatLog } from "#/chat/log.js";
import { readOrigin } from "#/chat/origin.js";
import type { PrLookup } from "#/chat/types.js";
import type { PrRecord } from "#/workstate/index.js";
import { chatTitle, joinChatSession, messageOf, openChatSession } from "#/chat/session.js";
import { openStore, type Store } from "#/store/index.js";

let store: Store | undefined;
afterEach(async () => {
  await store?.close();
  store = undefined;
});

const m = {
  messageId: "1700.1",
  at: "2026-01-01T00:00:00.000Z",
  channel: "D-1",
  text: "Can you look at ACME-41?",
  author: { id: "U-SAM" },
  direct: true,
  participant: true,
};

const files = [{ id: "F1", name: "log.txt", mimetype: "text/plain", size: 3, url: "x" }];

async function item() {
  store = await openStore("sqlite::memory:");
  await store.upsertSubject("ticket", "ACME-41", { title: "Coupon" });
  return store.enqueue({ person: "kofi", kind: "chat", title: "t", trigger: "human" });
}

describe("chat sessions the pipeline queues", () => {
  it("reads the message a chat.message carries, and nothing else", () => {
    expect(messageOf({ message: m })).toBe(m);
    expect(messageOf({})).toBeUndefined();
    expect(messageOf({ message: { channel: "D-1" } })).toBeUndefined();
  });

  it("titles a session by the message's first line, else its file", () => {
    expect(chatTitle({ text: "Fix it\nplease" })).toBe("Chat: Fix it");
    expect(chatTitle({ text: "x".repeat(100) })).toBe(`Chat: ${"x".repeat(79)}…`);
    expect(chatTitle({ text: "", files })).toBe("Chat: log.txt");
    expect(chatTitle({ text: " " })).toBe("Chat: (no text)");
  });

  it("gives the item the thread to answer in, the requester, and the message and tickets as its trigger", async () => {
    const i = await item();
    await openChatSession(store!, i, { ...m, files });
    expect(await readOrigin(store!, i.id)).toEqual({
      channel: "D-1",
      thread: "1700.1",
      requester: { id: "U-SAM" },
      direct: true,
      participant: true,
      claimed: [],
      text: m.text,
      files,
    });

    expect((await store!.getSubject("chat_thread", "D-1:1700.1"))?.data).toEqual({ itemId: i.id });
    expect(
      (await store!.listItemRefs(i.id)).map((r) => [r.type, r.ref, r.role]).toSorted(),
    ).toEqual([
      ["chat_message", "D-1:1700.1", "trigger"],
      ["chat_thread", "D-1:1700.1", "trigger"],
      ["ticket", "ACME-41", "mentioned"],
    ]);
  });

  it("answers in the thread of a reply, names the requester, and adds a later message as attached", async () => {
    const i = await item();
    await openChatSession(store!, i, {
      ...m,
      thread: "1600.1",
      author: { id: "U-SAM", name: "Sam" },
    });

    expect(await readOrigin(store!, i.id)).toMatchObject({
      thread: "1600.1",
      requester: { id: "U-SAM", name: "Sam" },
    });

    await joinChatSession(store!, i.id, { ...m, messageId: "1700.2", text: "and ACME-41 too" });
    expect(
      (await store!.listItemRefs(i.id))
        .filter((r) => r.ref === "D-1:1700.2")
        .map((r) => [r.type, r.role])
        .toSorted(),
    ).toEqual([
      ["chat_message", "attached"],
      ["chat_thread", "attached"],
    ]);
  });

  it("tells a reply in the thread of running work which item it is about, and leaves the thread with that work", async () => {
    const session = await item();
    const work = await store!.enqueue({
      person: "kofi",
      kind: "review_feedback",
      title: "review feedback: PR #4",
      trigger: "human",
      subject: { type: "pr", ref: "acme/app#4" },
    });

    await store!.addItemRefs(work.id, [
      { type: "chat_thread", ref: "D-1:1600.1", role: "trigger", source: "s" },
    ]);

    await store!.upsertSubject("chat_thread", "D-1:1600.1", { itemId: work.id });
    await openChatSession(store!, session, { ...m, thread: "1600.1" });
    expect((await readOrigin(store!, session.id))?.about).toEqual({
      id: work.id,
      title: "review feedback: PR #4",
      on: "acme/app#4",
      state: "running",
    });

    expect((await store!.getSubject("chat_thread", "D-1:1600.1"))?.data).toEqual({
      itemId: work.id,
    });

    expect(
      (await store!.listItemRefs(session.id)).filter((r) => r.type === "pr").map((r) => r.role),
    ).toEqual(["inferred"]);

    // Finished, the work leaves the thread to the session that answers in it.
    await store!.updateItem(work.id, { status: "done" });
    const next = await store!.enqueue({
      person: "kofi",
      kind: "chat",
      title: "t",
      trigger: "human",
    });

    await openChatSession(store!, next, { ...m, messageId: "1700.3", thread: "1600.1" });
    expect((await readOrigin(store!, next.id))?.about?.state).toBe("finished");
    expect((await store!.getSubject("chat_thread", "D-1:1600.1"))?.data).toEqual({
      itemId: next.id,
    });

    // A later reply still belongs to that work, through the session that answered first.
    const third = await store!.enqueue({
      person: "kofi",
      kind: "chat",
      title: "t",
      trigger: "human",
    });

    await openChatSession(store!, third, { ...m, messageId: "1700.5", thread: "1600.1" });
    expect((await readOrigin(store!, third.id))?.about).toMatchObject({
      id: work.id,
      state: "finished",
    });

    expect(
      (await store!.listItemRefs(third.id)).filter((r) => r.type === "pr").map((r) => r.ref),
    ).toEqual(["acme/app#4"]);
  });

  it("names no ticket or pull request for running work on neither", async () => {
    const session = await item();
    const work = await store!.enqueue({
      person: "kofi",
      kind: "question",
      title: "question: the cache size",
      trigger: "agent",
    });

    await store!.upsertSubject("chat_thread", "D-1:1600.1", { itemId: work.id });
    await openChatSession(store!, session, { ...m, thread: "1600.1" });
    expect((await readOrigin(store!, session.id))?.about).toEqual({
      id: work.id,
      title: "question: the cache size",
      state: "running",
    });
  });

  it("goes on with the conversation of the session that answered in the thread before, but not someone else's", async () => {
    const first = await item();
    await store!.updateItem(first.id, { sessionId: "s-1", status: "done" });
    await openChatSession(store!, first, m);
    const second = await store!.enqueue({
      person: "kofi",
      kind: "chat",
      title: "t",
      trigger: "human",
    });

    await openChatSession(store!, second, { ...m, messageId: "1700.2", thread: "1700.1" });
    expect((await store!.getItem(second.id))?.sessionId).toBe("s-1");
    expect((await readOrigin(store!, second.id))?.about).toBeUndefined();

    const other = await store!.enqueue({
      person: "pia",
      kind: "chat",
      title: "t",
      trigger: "human",
    });

    await openChatSession(store!, other, { ...m, messageId: "1700.4", thread: "1700.1" });
    expect((await store!.getItem(other.id))?.sessionId ?? null).toBeNull();
  });

  describe("the pull requests and tickets it names", () => {
    const repo = (name: string) => ({ host: "git.acme.example", owner: "acme", name });
    const pr = (name: string, number: number) =>
      ({
        ref: { repo: repo(name), number },
        url: `https://git.acme.example/acme/${name}/pull/${number}`,
      }) as PrRecord;

    const prs: PrLookup = {
      pullRequests: (n) =>
        n === 57 ? [pr("app", 57), pr("web", 57)] : n === 3 ? [pr("app", 3)] : [],
      prSubject: (ref) => `acme/${ref.repo.name}#${ref.number}`,
    };

    const named = async (id: string) =>
      (await store!.listItemRefs(id))
        .filter((r) => r.role === "mentioned")
        .map((r) => [r.type, r.ref, r.source, r.url ?? null])
        .toSorted((a, b) => String(a[1]).localeCompare(String(b[1])));

    it("adds a pull request by its link in its repository only, and a bare number in each repository that has it", async () => {
      const i = await item();
      await openChatSession(
        store!,
        i,
        {
          ...m,
          text: "CI still fails on https://git.acme.example/acme/web/pull/57, see PR 3 and #99",
        },
        prs,
      );

      expect(await named(i.id)).toEqual([
        ["pr", "acme/app#3", "chat:D-1:1700.1", "https://git.acme.example/acme/app/pull/3"],
        ["pr", "acme/web#57", "chat:D-1:1700.1", "https://git.acme.example/acme/web/pull/57"],
      ]);

      await joinChatSession(store!, i.id, { ...m, messageId: "1700.2", text: "and #57" }, prs);
      expect((await named(i.id)).map((r) => r[1])).toEqual([
        "acme/app#3",
        "acme/app#57",
        "acme/web#57",
      ]);
    });

    it("adds what the latest earlier messages of the thread name, each from its own message", async () => {
      const i = await item();
      const say = (messageId: string, text: string) =>
        appendChatLog(store!, "D-1:1600.1", { messageId, author: { id: "U-SAM" }, at: "t", text });

      await say("1600.1", "ACME-41 is the coupon bug");
      for (let n = 2; n <= 7; n++) {
        await say(`1600.${n}`, n === 3 ? "its fix is PR 3" : "noted");
      }

      await say("1700.1", "CI still fails on it");
      await openChatSession(
        store!,
        i,
        { ...m, text: "CI still fails on it", thread: "1600.1" },
        prs,
      );

      // The ticket's message is six messages back: only the five latest are read.
      expect(await named(i.id)).toEqual([
        ["pr", "acme/app#3", "chat:D-1:1600.3", "https://git.acme.example/acme/app/pull/3"],
      ]);
    });
  });
});
