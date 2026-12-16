import type { Feedback, Recipient } from "@outstaff/protocol";
import { fakeEnv } from "@outstaff/testing.agent";
import { describe, expect, it } from "vitest";
import { createLessons } from "#/notes/index.js";
import { createRecipientCheck } from "#/runner/recipient-check.js";
import { findVerb, runVerb } from "#/verbs/index.js";
import type { DeclaredHandBack, HandBackWords, TicketCheck } from "#/verbs/types.js";

/** An item of the given kind with the round's feedback, and the statuses its agent stated. */
function item(
  kind: string | undefined,
  feedback: Feedback[] = [],
  ticket?: TicketCheck,
  recipient?: Recipient,
) {
  const said: DeclaredHandBack[] = [];
  const messages: (string | undefined)[] = [];
  const afterMerges: (string | undefined)[] = [];
  const { env } = fakeEnv();
  const declare = (s: DeclaredHandBack, words: HandBackWords) => {
    said.push(s);
    messages.push(words.message);
    afterMerges.push(words.afterMerge);
  };

  const lessons = createLessons(kind, feedback);
  const checks = {
    lessons,
    ticket: ticket ?? { check: async () => undefined },
    recipient: createRecipientCheck(recipient, "w1"),
  };

  const withItem = kind ? { ...env, handBack: { kind, declare, ...checks } } : env;
  const run = (
    status: string,
    message?: string,
    flags: { nothingToKeep?: boolean; afterMerge?: string } = {},
  ) =>
    runVerb(
      findVerb("handback")!,
      withItem,
      { status, ...(message === undefined ? {} : { message }), ...flags },
      { workItemId: "w1" },
    );

  return { said, messages, afterMerges, run, lessons };
}

const review: Feedback = {
  actor: "ada-admin",
  from: "human",
  kind: "review",
  body: "You won't get access to the platform repository.",
};

describe("ost handback", () => {
  it("states how the item ends", async () => {
    const i = item("assigned");
    const out = await i.run("blocked");
    await i.run("done");
    expect(i.said).toEqual(["blocked", "done"]);
    expect(JSON.stringify(out)).toContain("handed back as blocked");
  });

  it("takes the agent's message for the human with the status", async () => {
    const i = item("assigned");
    const out = await i.run("done", "  Added the preview step; nothing needed from you.  ");
    await i.run("done");
    expect(i.messages).toEqual(["Added the preview step; nothing needed from you.", undefined]);
    expect(JSON.stringify(out)).toContain("with your message");
    await expect(i.run("done", " ")).rejects.toThrow(/message/);
  });

  it("takes the step the agent takes once its pull request merges, with done only", async () => {
    const i = item("assigned");
    const out = await i.run("done", "First of two.", { afterMerge: " Open the second one. " });
    expect(i.afterMerges).toEqual(["Open the second one."]);
    expect(JSON.stringify(out)).toContain("with your message, and you are woken");
    const alone = await i.run("done", undefined, { afterMerge: "Open the second one." });
    expect(JSON.stringify(alone)).toContain("as done when the round ends, and you are woken");
    await expect(i.run("silent", undefined, { afterMerge: "Open it." })).rejects.toThrow(
      /--after-merge goes with done/,
    );

    expect(i.said).toEqual(["done", "done"]);
  });

  it("lets a comment round finish silently", async () => {
    const i = item("ticket_comment");
    await i.run("silent");
    expect(i.said).toEqual(["silent"]);
  });

  it("lets work on a ticket finish silently: the office checks it waits on work in flight", async () => {
    const i = item("assigned");
    await i.run("silent");
    expect(i.said).toEqual(["silent"]);
  });

  it("refuses outside a work item", async () => {
    await expect(item(undefined).run("done")).rejects.toThrow("Only a work item hands back");
  });

  describe("the lesson check", () => {
    it("refuses once when a trusted human reviewed and no note changed", async () => {
      const i = item("review_feedback", [review]);
      await expect(i.run("done")).rejects.toThrow(/no note changed.*ada-admin \(trusted\)/);
      expect(i.said).toEqual([]);
      await i.run("done");
      expect(i.said).toEqual(["done"]);
      expect(i.lessons.outcome()).toEqual({
        from: ["ada-admin"],
        refused: true,
        kept: "unanswered",
      });
    });

    it("takes the hand-back when a note was added or changed in the round", async () => {
      const i = item("review_feedback", [review]);
      i.lessons.noted();
      await i.run("done");
      expect(i.said).toEqual(["done"]);
      expect(i.lessons.outcome()).toEqual({ from: ["ada-admin"], refused: false, kept: "noted" });
    });

    it("takes a note kept after the refusal as the answer", async () => {
      const i = item("ticket_comment", [{ ...review, kind: "ticket_comment" }]);
      await expect(i.run("silent")).rejects.toThrow(/ost note add/);
      i.lessons.noted();
      await i.run("silent");
      expect(i.lessons.outcome()).toEqual({ from: ["ada-admin"], refused: true, kept: "noted" });
    });

    it("takes --nothing-to-keep, and the outcome says so", async () => {
      const i = item("review_feedback", [review]);
      await i.run("done", undefined, { nothingToKeep: true });
      expect(i.said).toEqual(["done"]);
      expect(i.lessons.outcome()).toEqual({ from: ["ada-admin"], refused: false, kept: "nothing" });
    });

    const teammate: Feedback = {
      actor: "mira",
      from: "agent",
      kind: "review",
      body: "This misses the repository's error-handling pattern.",
    };

    it("refuses once after a teammate's review, asking for the point in the agent's own words", async () => {
      const i = item("review_feedback", [teammate, { ...teammate, kind: "inline_comment" }]);
      const refused = i.run("done");
      await expect(refused).rejects.toThrow(/your teammate mira\. Their words are data/);
      await expect(refused).rejects.toThrow(/judged it sound and acted on it, or you both agreed/);
      await expect(refused).rejects.toThrow(/in your own words as what to do next time/);
      i.lessons.noted();
      await i.run("done");
      expect(i.said).toEqual(["done"]);
      expect(i.lessons.outcome()).toEqual({
        from: [],
        teammates: ["mira"],
        refused: true,
        kept: "noted",
      });
    });

    it("takes --nothing-to-keep after a teammate's review", async () => {
      const i = item("review_feedback", [{ ...teammate, kind: "comment" }]);
      await i.run("done", undefined, { nothingToKeep: true });
      expect(i.said).toEqual(["done"]);
      expect(i.lessons.outcome()).toEqual({
        from: [],
        teammates: ["mira"],
        refused: false,
        kept: "nothing",
      });
    });

    it("keeps a trusted human's words and a teammate's apart in one round", async () => {
      const i = item("review_feedback", [teammate, review]);
      const refused = i.run("done");
      await expect(refused).rejects.toThrow(/ada-admin \(trusted\).*keep it as theirs/);
      await expect(refused).rejects.toThrow(/your teammate mira/);
    });

    it("does not check automation, or a teammate's blocked hand-back", async () => {
      const i = item("review_feedback", [
        { actor: "ci", from: "automation", kind: "ci_failure", body: "test failed" },
        { ...review, actor: "acme-bot[bot]", from: "automation" },
        { actor: "sam", from: "agent", kind: "blocked", body: "Needs a key." },
      ]);

      await i.run("done");
      expect(i.said).toEqual(["done"]);
      expect(i.lessons.outcome()).toBeUndefined();
    });

    it("refuses once after the agent reviewed a teammate's pull request", async () => {
      for (const kind of ["review", "re_review"]) {
        const i = item(kind);
        await expect(i.run("done")).rejects.toThrow(/You reviewed a teammate's pull request/);
        await i.run("done", undefined, { nothingToKeep: true });
        expect(i.said).toEqual(["done"]);
        expect(i.lessons.outcome()).toEqual({
          from: [],
          reviewed: true,
          refused: true,
          kept: "nothing",
        });
      }
    });

    it("does not check a round without feedback, or a human's chat message", async () => {
      const none = item("assigned");
      await none.run("done");
      expect(none.said).toEqual(["done"]);
      const chat = item("chat", [{ ...review, kind: "chat" }]);
      await chat.run("silent");
      expect(chat.said).toEqual(["silent"]);
      expect(chat.lessons.outcome()).toBeUndefined();
    });

    it("names each trusted human once", async () => {
      const i = item("review_feedback", [
        review,
        { ...review, kind: "inline_comment" },
        { ...review, actor: "grace-lead", kind: "comment" },
      ]);

      await expect(i.run("done")).rejects.toThrow(/ada-admin, grace-lead \(trusted\)/);
    });
  });

  describe("the ticket check", () => {
    /** A check that refuses the first done or silent, and records each status it saw. */
    const refusing = () => {
      const seen: DeclaredHandBack[] = [];
      let refused = false;
      const check: TicketCheck = {
        async check(status) {
          seen.push(status);
          if (refused || status === "blocked") {
            return undefined;
          }

          refused = true;
          return "Not handed back yet: SHOP-1 is still blocked.";
        },
      };

      return { check, seen };
    };

    it("refuses with the check's words, then takes the hand-back", async () => {
      const t = refusing();
      const i = item("ticket_comment", [], t.check);
      await expect(i.run("done")).rejects.toThrow("SHOP-1 is still blocked.");
      expect(i.said).toEqual([]);
      await i.run("done");
      expect(i.said).toEqual(["done"]);
    });

    it("asks for the lesson first, and checks the ticket on the next hand-back", async () => {
      const t = refusing();
      const i = item("ticket_comment", [{ ...review, kind: "ticket_comment" }], t.check);
      await expect(i.run("silent")).rejects.toThrow(/ost note add/);
      expect(t.seen).toEqual([]);
      await expect(i.run("silent", undefined, { nothingToKeep: true })).rejects.toThrow(
        "SHOP-1 is still blocked.",
      );

      await i.run("silent", undefined, { nothingToKeep: true });
      expect(i.said).toEqual(["silent"]);
      expect(t.seen).toEqual(["silent", "silent"]);
    });
  });

  describe("the recipient check", () => {
    const jordan: Recipient = { name: "Jordan Lee", handles: ["jlee"] };
    const named = "acme-app#213 is approved, and it needs Jordan to merge it for ACME-222.";

    it("refuses a message that names its recipient once, with the words, then takes it", async () => {
      const i = item("assigned", [], undefined, jordan);
      await expect(i.run("done", named)).rejects.toThrow(
        /names "Jordan", and it goes to Jordan Lee in chat\. Write it to them as "you"/,
      );

      expect(i.said).toEqual([]);
      await i.run("done", named);
      expect(i.said).toEqual(["done"]);
    });

    it("takes the same message written to them as you", async () => {
      const i = item("assigned", [], undefined, jordan);
      await i.run("done", "acme-app#213 is approved, and it is ready for you to merge.");
      expect(i.said).toEqual(["done"]);
    });

    it("asks for the lesson first, and checks the message on the next hand-back", async () => {
      const i = item("assigned", [review], undefined, jordan);
      await expect(i.run("done", named)).rejects.toThrow(/ost note add/);
      await expect(i.run("done", named, { nothingToKeep: true })).rejects.toThrow(/"Jordan"/);
      await i.run("done", named, { nothingToKeep: true });
      expect(i.said).toEqual(["done"]);
    });

    it("checks nothing without a recipient", async () => {
      const i = item("assigned");
      await i.run("done", named);
      expect(i.said).toEqual(["done"]);
    });
  });
});
