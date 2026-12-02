import { silentLogger, type ChatMessage } from "@outstaff/core";
import { createFakeChat } from "@outstaff/core/fakes";
import { beforeEach, describe, expect, it } from "vitest";
import { createFakeOffice } from "#/verbs/office.js";
import type { Offer } from "#/office-client/index.js";
import { chatContext } from "#/runner/chat-context.js";
import type { ChatContextDeps } from "#/runner/chat.types.js";

const DIRECT = "D-U0ADA00001";
const ADA = { authorId: "U0ADA00001", authorName: "Ada" };

const ANSWERED = "The message you are answering:";
const THREAD = "It is a reply in a thread.";
const OUTSIDE = "Earlier messages of this conversation, outside the thread, oldest first.";
const EARLIER = "Earlier messages of this conversation, oldest first:";

const offerIn = (thread: string, { channel = DIRECT, kind = "chat" } = {}): Offer => ({
  workItem: {
    id: "c1",
    kind,
    title: "Chat",
    priority: 0,
    trigger: "human",
    origin: {
      channel,
      thread,
      requester: { id: ADA.authorId, name: ADA.authorName },
      direct: channel === DIRECT,
      participant: true,
    },
  },
  context: { journal: [], subjects: [], links: [] },
});

/** The labels and messages of the conversation part, in order, without the current work after it. */
const conversationOf = (text: string | undefined) =>
  (text ?? "")
    .split("\n\nYour current work")[0]!
    .split("\n")
    .filter((l) => !l.startsWith("The chat conversation you are answering"))
    .map((l) => l.replace(/^- \[[^\]]*\] /, "- "))
    .map((l) => (l.endsWith(":") ? l.slice(0, l.indexOf(".") + 1) || l : l))
    .filter((l) => l !== "");

describe("chat context", () => {
  let chat: ReturnType<typeof createFakeChat>;
  let warnings: string[];
  let deps: ChatContextDeps;

  const ada = (text: string, thread?: string) =>
    chat.seed.inbound({ channel: DIRECT, ...ADA, text, ...(thread ? { thread } : {}) });

  beforeEach(() => {
    chat = createFakeChat();
    warnings = [];
    deps = {
      chat,
      office: createFakeOffice({ currentWork: "Nothing." }),
      log: { ...silentLogger, warn: (m) => void warnings.push(m) },
      historyLimit: 10,
      now: () => new Date("2030-01-01T03:00:00Z"),
      describe: () => [],
    };
  });

  it("answers a reply in a notice's thread with that thread, and the other notices apart, outside it", async () => {
    await ada("Please design the checkout");
    await chat.post(DIRECT, "Design for ACME-61 is ready for your review.");
    const notice = await chat.post(DIRECT, "Design for ACME-75 is ready for your review.");
    await ada("Thanks", "unrelated");
    const reply = await ada("The design looks good, consider it approved", notice.id);

    const text = await chatContext(deps, offerIn(notice.thread));
    expect(conversationOf(text)).toEqual([
      ANSWERED,
      "- Ada: The design looks good, consider it approved",
      "It is a reply in a thread.",
      "- bot (agent): Design for ACME-75 is ready for your review.",
      "Earlier messages of this conversation, outside the thread, oldest first.",
      "- Ada: Please design the checkout",
      "- bot (agent): Design for ACME-61 is ready for your review.",
    ]);

    expect(text).toContain(
      "starting with the message that started it, which is what the thread is about:",
    );

    expect(text).toContain("They are not part of the thread, and the reply is not about them:");
    expect(text).toContain(`[2030-01-01 00:00 UTC, 2 h ago] Ada: ${reply.text}`);
  });

  it("starts the thread with the message that started it however long it is, saying how many are left out", async () => {
    deps.historyLimit = 3;
    const notice = await chat.post(DIRECT, "Design for ACME-75 is ready for your review.");
    for (const n of [1, 2, 3, 4]) {
      await ada(`note ${n}`, notice.id);
    }

    expect(conversationOf(await chatContext(deps, offerIn(notice.thread)))).toEqual([
      ANSWERED,
      "- Ada: note 4",
      "It is a reply in a thread.",
      "- bot (agent): Design for ACME-75 is ready for your review.",
      "  (1 more messages of the thread left out here)",
      "- Ada: note 2",
      "- Ada: note 3",
    ]);
  });

  it("answers a top-level message of a direct conversation without a thread, after the earlier messages in time order", async () => {
    await chat.post(DIRECT, "Design for ACME-61 is ready for your review.");
    const first = await ada("What is left on ACME-61?");
    const second = await ada("And on ACME-75?");
    const unordered: typeof chat.history = async (channel, o) =>
      (await chat.history(channel, o)).toReversed();

    deps.chat = { ...chat, history: unordered };
    const text = await chatContext(deps, offerIn(first.id));
    expect(conversationOf(text)).toEqual([
      ANSWERED,
      `- Ada: ${second.text}`,
      EARLIER,
      "- bot (agent): Design for ACME-61 is ready for your review.",
      `- Ada: ${first.text}`,
    ]);

    expect(text).not.toContain(THREAD);
    expect(text).not.toContain(OUTSIDE);
  });

  it("answers the message that started the thread in a channel, or for work filed from a direct message", async () => {
    const channel = "C-shop";
    const said = (text: string) => chat.seed.inbound({ channel, ...ADA, text });
    const asked = await said("Can someone fix the footer?");
    await said("Unrelated: lunch at noon");
    expect(conversationOf(await chatContext(deps, offerIn(asked.id, { channel })))).toEqual([
      ANSWERED,
      `- Ada: ${asked.text}`,
    ]);

    const filed = await ada("Fix the footer");
    await ada("And the header, separately");
    expect(
      conversationOf(await chatContext(deps, offerIn(filed.id, { kind: "assigned" }))),
    ).toEqual([ANSWERED, `- Ada: ${filed.text}`]);
  });

  it("gives the replies to the message answered when it started a thread, without it twice", async () => {
    const asked = await ada("Fix the footer");
    await chat.post(DIRECT, "Filed ACME-80 for it.", { thread: asked.id });
    const text = await chatContext(deps, offerIn(asked.id, { kind: "assigned" }));
    expect(conversationOf(text)).toEqual([
      ANSWERED,
      `- Ada: ${asked.text}`,
      "It started a thread.",
      "- bot (agent): Filed ACME-80 for it.",
    ]);

    expect(text).not.toContain(THREAD);
  });

  it("leaves out messages written after the one answered", async () => {
    const asked = await ada("Is ACME-61 done?");
    await chat.post(DIRECT, "Design for ACME-75 is ready for your review.");
    expect(conversationOf(await chatContext(deps, offerIn(asked.id)))).toEqual([
      ANSWERED,
      `- Ada: ${asked.text}`,
    ]);
  });

  it("keeps the thread when the rest of the conversation cannot be read", async () => {
    const notice = await chat.post(DIRECT, "Design for ACME-75 is ready for your review.");
    await ada("approved", notice.id);
    deps.chat = {
      ...chat,
      history: async (channel, o) => {
        if (!o.thread) {
          throw new Error("rate limited");
        }

        return chat.history(channel, o);
      },
    };

    expect(conversationOf(await chatContext(deps, offerIn(notice.thread)))).toEqual([
      ANSWERED,
      "- Ada: approved",
      "It is a reply in a thread.",
      "- bot (agent): Design for ACME-75 is ready for your review.",
    ]);
  });

  it("has only the current work when the thread cannot be read, or nothing is in it", async () => {
    deps.chat = {
      ...chat,
      history: async (): Promise<ChatMessage[]> => {
        throw new Error("down");
      },
    };

    const failed = await chatContext(deps, offerIn("gone"));
    expect(warnings).toEqual(["could not read the chat history"]);
    expect(failed?.startsWith("\nYour current work")).toBe(true);

    deps.chat = chat;
    const empty = await chatContext(deps, offerIn("gone"));
    expect(empty?.startsWith("\nYour current work")).toBe(true);
  });
});
