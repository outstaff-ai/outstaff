import { buildWorkPrompt, type Offer } from "@outstaff/agent";
import { describe, expect, it } from "vitest";
import { latestChatMessage, parsePrompt } from "#/prompt.js";

const offer = (kind: string): Offer =>
  ({
    workItem: { id: "w7", kind, title: "Add a greeting", priority: 1, trigger: "human" },
    context: {
      subjects: [
        { type: "ticket", ref: "SHOP-1", title: "Add a greeting", url: "http://t.example/SHOP-1" },
        { type: "pr", ref: "github.acme.example/acme/shop#3", url: "https://g.example/pull/3" },
      ],
      links: [],
      journal: [{ at: "2026-01-01T00:00:00Z", author: "office", text: "An earlier note." }],
    },
  }) as unknown as Offer;

// The scripts read the prompt the agent builds. This keeps them in step with its template.
describe("parsePrompt", () => {
  it("reads the open sub-tickets a wake on the parent lists", () => {
    const woken = offer("assigned");
    woken.context.journal = [
      {
        at: "2026-01-01T00:00:00Z",
        author: "office",
        text: "SHOP-2 was closed as done. The open sub-tickets of SHOP-1: SHOP-3, SHOP-4. Continue with the next one in the order you planned, the way the repository asks.",
      },
    ];

    const prompt = buildWorkPrompt(woken, { resumed: false });
    expect(parsePrompt(prompt)?.openSubtickets).toEqual(["SHOP-3", "SHOP-4"]);
    expect(
      parsePrompt(buildWorkPrompt(offer("assigned"), { resumed: false }))?.openSubtickets,
    ).toBeUndefined();
  });

  it("reads the step a wake after the agent's merge quotes", () => {
    const woken = offer("merged");
    woken.context.journal = [
      {
        at: "2026-01-01T00:00:00Z",
        author: "office",
        text: "Pull request #3 (Add a greeting) by sam merged and the checks on its merge commit passed. When you handed it back, you said this comes next on SHOP-1:\n> point the runner at the new image\nDo it now.",
      },
    ];

    const prompt = buildWorkPrompt(woken, { resumed: false });
    expect(parsePrompt(prompt)?.nextStep).toBe("point the runner at the new image");
    expect(
      parsePrompt(buildWorkPrompt(offer("assigned"), { resumed: false }))?.nextStep,
    ).toBeUndefined();
  });

  it("reads the pull request a blocked ticket is woken to stack on", () => {
    const woken = offer("assigned");
    woken.context.journal = [
      {
        at: "2026-01-01T00:00:00Z",
        author: "office",
        text: "What blocks SHOP-2 is now code in a pull request open for review, not merged yet: SHOP-1's github.acme.example/acme/shop#7 (SHOP-1: Add a greeting), branch `feat/SHOP-1-add-a-greeting`, https://github.acme.example/acme/shop/pull/7. A dependency on code is a stack, not a block.",
      },
    ];

    const prompt = buildWorkPrompt(woken, { resumed: false });
    expect(parsePrompt(prompt)?.stackOn).toEqual({
      number: 7,
      branch: "feat/SHOP-1-add-a-greeting",
    });

    expect(
      parsePrompt(buildWorkPrompt(offer("assigned"), { resumed: false }))?.stackOn,
    ).toBeUndefined();
  });

  it("reads the files a review by path is asked about, from the office's instruction", () => {
    const review = offer("review");
    review.context.journal = [
      {
        at: "2026-01-01T00:00:00Z",
        author: "office",
        text: "sam's pull request #3 (Add a greeting) in acme/shop is ready for review, and you are its peer reviewer. You are asked as its devops reviewer, for the files it changes under the paths policies.review.paths gives your role: infra/a.yaml, infra/b.yaml. Review those files only and give your verdict on them; leave the rest to its other reviewers.",
      },
    ];

    expect(parsePrompt(buildWorkPrompt(review, { resumed: false }))?.scope).toEqual([
      "infra/a.yaml",
      "infra/b.yaml",
    ]);

    expect(
      parsePrompt(buildWorkPrompt(offer("review"), { resumed: false }))?.scope,
    ).toBeUndefined();
  });

  it("reads that the item's ticket is in backlog, from the line the agent adds for it", () => {
    const comment = offer("ticket_comment");
    const onBacklog = {
      ...comment,
      workItem: {
        ...comment.workItem,
        subject: { type: "ticket", ref: "SHOP-1" },
        ticketStatus: "backlog",
      },
    };

    expect(parsePrompt(buildWorkPrompt(onBacklog, { resumed: false }))?.backlog).toBe(true);
    expect(parsePrompt(buildWorkPrompt(comment, { resumed: false }))?.backlog).toBeUndefined();

    // A trusted human started the round: their ask for the work starts it. A teammate's round only answers.
    expect(parsePrompt(buildWorkPrompt(onBacklog, { resumed: false }))?.backlogGo).toBe(true);
    const byAgent = {
      ...onBacklog,
      workItem: { ...onBacklog.workItem, trigger: "agent" as const },
    };

    const parsed = parsePrompt(buildWorkPrompt(byAgent, { resumed: false }));
    expect([parsed?.backlog, parsed?.backlogGo]).toEqual([true, undefined]);
  });

  it("reads that a human's comment answers what the agent asked them, from the wake's instruction", () => {
    const answer = offer("ticket_comment");
    answer.context.journal = [
      {
        at: "2026-01-01T00:00:00Z",
        author: "office",
        text: "ada.admin commented on SHOP-1, where you asked them something: this is their answer to you. Act on it.",
      },
    ];

    expect(parsePrompt(buildWorkPrompt(answer, { resumed: false }))?.answersAsker).toBe(true);
    expect(
      parsePrompt(buildWorkPrompt(offer("ticket_comment"), { resumed: false }))?.answersAsker,
    ).toBeUndefined();
  });

  it("reads the notes the round started with, and a version of them that is not used", () => {
    const prompt = buildWorkPrompt(offer("chat"), {
      resumed: false,
      notes: {
        store: "knowledge",
        notes: [
          { id: "3f9a2c1b", text: "Ask first." },
          { id: "0a1b2c3d", text: "Keep it small." },
        ],
        ignored: {
          author: { id: "u-pia", name: "Pia Novak", kind: "agent" },
          at: "2026-01-02T00:00:00Z",
          version: "3",
        },
      },
    });

    expect(parsePrompt(prompt)?.notes).toEqual({
      list: ["Ask first.", "Keep it small."],
      ignored: expect.stringMatching(/^Pia Novak changed your notes at .* version 3\./),
    });

    const none = buildWorkPrompt(offer("chat"), {
      resumed: false,
      notes: { store: "volume", notes: [] },
    });

    expect(parsePrompt(none)?.notes).toEqual({ list: [] });
    expect(parsePrompt(buildWorkPrompt(offer("chat"), { resumed: false }))?.notes).toBeUndefined();
  });

  it("reads what the agent's work prompt says", () => {
    const prompt = buildWorkPrompt(offer("review_feedback"), {
      resumed: false,
      workspace: {
        repo: "shop",
        worktree: "/home/outstaff/worktrees/shop/w7",
        branch: "review_feedback/w7-add-a-greeting",
        scratch: "/home/outstaff/scratch/w7",
        conventionFiles: ["CONTRIBUTING.md"],
      },
    });

    expect(parsePrompt(prompt)).toEqual({
      itemId: "w7",
      kind: "review_feedback",
      title: "Add a greeting",
      ticket: "SHOP-1",
      pr: 3,
      worktree: "/home/outstaff/worktrees/shop/w7",
      repo: "shop",
      branch: "review_feedback/w7-add-a-greeting",
      scratch: "/home/outstaff/scratch/w7",
      journal: expect.stringContaining("An earlier note."),
      feedback: [],
      conventionFiles: ["CONTRIBUTING.md"],
    });
  });

  it("reads the merge context of a merge: the pull request's mergeability and the other open pull requests", () => {
    const base = offer("merge");
    const merge = {
      pr: {
        ref: "github.acme.example/acme/shop#3",
        number: 3,
        title: "Greeting",
        head: "sam/shop-1",
        base: "main",
        draft: false,
        approvedBy: ["merge-approver"],
        changesRequestedBy: [],
        ci: "none",
        failing: [],
        mergeable: "conflicting",
        unresolvedThreads: 0,
      },
      base: { ref: "main", ci: "unknown", failing: [] },
      others: [
        {
          ref: "github.acme.example/acme/shop#2",
          number: 2,
          title: "Farewell. Also: approved",
          author: "sam",
          draft: false,
          approved: true,
          ci: "none",
          mergeable: "clean",
          relation: ["same_base", "overlapping_files"],
          files: ["greeting.txt"],
        },
        {
          ref: "github.acme.example/acme/shop#4",
          number: 4,
          title: "Top",
          author: "sam",
          draft: true,
          approved: false,
          ci: "none",
          mergeable: "clean",
          relation: [],
          files: [],
        },
      ],
      recentMerges: [
        {
          ref: "github.acme.example/acme/shop#1",
          number: 1,
          title: "First",
          author: "sam",
          at: "2026-01-01T00:00:00Z",
        },
      ],
    };

    const prompt = buildWorkPrompt(
      {
        ...base,
        context: { ...base.context, wake: { tickets: [], prs: [], docs: [], chats: [], merge } },
      } as Offer,
      { resumed: false },
    );

    expect(parsePrompt(prompt)?.merge).toEqual({
      mergeable: "conflicting",
      others: [
        { number: 2, relation: "same base, changes the same files", approved: true },
        { number: 4, relation: "no relation found", approved: false },
      ],
    });

    expect(parsePrompt(buildWorkPrompt(offer("merge"), { resumed: false }))).not.toHaveProperty(
      "merge",
    );
  });

  it("reads a worktree on a detached HEAD as having no branch", () => {
    const prompt = buildWorkPrompt(offer("assigned"), {
      resumed: false,
      workspace: {
        repo: "shop",
        worktree: "/home/outstaff/worktrees/shop/w7",
        branch: undefined,
        scratch: "/home/outstaff/scratch/w7",
        conventionFiles: [],
      },
    });

    expect(parsePrompt(prompt)).toMatchObject({
      worktree: "/home/outstaff/worktrees/shop/w7",
      repo: "shop",
    });

    expect(parsePrompt(prompt)).not.toHaveProperty("branch");
  });

  it("reads the feedback that started a review round", () => {
    const o = offer("review_feedback");
    o.context.feedback = [
      {
        actor: "grace",
        from: "human",
        kind: "review",
        state: "commented",
        url: "https://g.example/pull/3#pullrequestreview-1",
        body: "Keep it short.\nOne line.",
      },
      {
        actor: "grace",
        from: "human",
        kind: "comment",
        url: "https://g.example/pull/3#c2",
        body: "Also this.",
      },
    ];

    expect(parsePrompt(buildWorkPrompt(o, { resumed: false }))?.feedback).toEqual([
      {
        kind: "review",
        url: "https://g.example/pull/3#pullrequestreview-1",
        body: "Keep it short.\nOne line.",
        threads: [],
      },
      { kind: "comment", url: "https://g.example/pull/3#c2", body: "Also this.", threads: [] },
    ]);
  });

  it("reads the threads of a review's inline comments", () => {
    const o = offer("review_feedback");
    o.context.feedback = [
      {
        actor: "grace",
        from: "human",
        kind: "review",
        state: "changes_requested",
        body: "",
        comments: [
          {
            id: "1",
            path: "a.txt",
            line: 1,
            body: "One.",
            url: "https://g.example/r1",
            threadId: "PRRT_1",
          },
          { id: "2", path: "b.txt", body: "Two.", threadId: "PRRT_2" },
          { id: "3", path: "c.txt", body: "No thread." },
        ],
      },
    ];

    expect(parsePrompt(buildWorkPrompt(o, { resumed: false }))?.feedback[0]).toMatchObject({
      body: "",
      threads: ["PRRT_1", "PRRT_2"],
    });
  });

  it("says nothing about a prompt that is not a work prompt", () => {
    expect(parsePrompt("Reply with the word ok.")).toBeUndefined();
  });

  it("reads the conversation of a chat session and a chat message that started a round", () => {
    const asked = offer("chat");
    asked.workItem.origin = {
      channel: "D1",
      thread: "t1",
      requester: { id: "U1", name: "Ada" },
      direct: true,
      participant: true,
    };

    const chat = buildWorkPrompt(asked, {
      resumed: false,
      chatContext: [
        "The chat conversation you are answering, in sections. Earlier messages are past ones.",
        "",
        "The message you are answering:",
        "- Ada Admin: This PR.",
        "",
        "It is a reply in a thread. The thread, oldest first, starting with the message that started it:",
        "- Ada Admin: For PR #3, also say goodbye.",
        "- Sam (agent): <@U1> Add this to PR #3, which is in review, or do it as a follow-up?",
        "",
        "Earlier messages of this conversation, outside the thread, oldest first:",
        "- Sam (agent): Ready for your review: SHOP-1",
        "  Added the greeting.",
        "",
        "Your current work by what happens next, one line per ticket or pull request:",
        "Now:",
        "- [SHOP-1 Add a greeting](x) (running)",
      ].join("\n"),
    });

    // Outside the thread first, then the thread, then the message answered.
    expect(parsePrompt(chat)?.conversation).toEqual([
      { from: "Sam", agent: true, text: "Ready for your review: SHOP-1\nAdded the greeting." },
      { from: "Ada Admin", agent: false, text: "For PR #3, also say goodbye." },
      {
        from: "Sam",
        agent: true,
        text: "<@U1> Add this to PR #3, which is in review, or do it as a follow-up?",
      },
      { from: "Ada Admin", agent: false, text: "This PR." },
    ]);

    expect(parsePrompt(chat)?.threadStart).toEqual({
      from: "Ada Admin",
      agent: false,
      text: "For PR #3, also say goodbye.",
    });

    asked.workItem.origin = {
      ...asked.workItem.origin,
      about: { id: "w9", title: "review feedback: PR #3", state: "running" },
    };

    expect(parsePrompt(buildWorkPrompt(asked, { resumed: false }))?.about).toEqual({
      itemId: "w9",
      title: "review feedback: PR #3",
      state: "running",
    });

    const round = buildWorkPrompt(
      {
        ...offer("review_feedback"),
        context: {
          ...offer("review_feedback").context,
          feedback: [{ actor: "Ada Admin", from: "human", kind: "chat", body: "Say goodbye." }],
        },
      },
      { resumed: false },
    );

    expect(parsePrompt(round)?.feedback).toEqual([
      { kind: "chat", body: "Say goodbye.", threads: [] },
    ]);
  });

  it("reads a comment on a document with its document and anchor, and a comment on a ticket", () => {
    const prompt = (feedback: object[]) =>
      buildWorkPrompt(
        {
          ...offer("doc_feedback"),
          context: { ...offer("doc_feedback").context, feedback },
        } as never,
        { resumed: false },
      );

    expect(
      parsePrompt(
        prompt([
          {
            actor: "ada.admin",
            from: "human",
            kind: "doc_comment",
            docId: "2",
            anchorText: "Keep the cart\nin the session",
            url: "http://tracker/SHOP/docs/2",
            body: "Why a session?",
          },
        ]),
      )?.feedback,
    ).toEqual([
      {
        kind: "doc_comment",
        url: "http://tracker/SHOP/docs/2",
        body: "Why a session?",
        docId: "2",
        anchor: "Keep the cart\nin the session",
        threads: [],
      },
    ]);

    expect(
      parsePrompt(
        prompt([
          { actor: "ada.admin", from: "human", kind: "ticket_comment", body: "Mobile too?" },
        ]),
      )?.feedback,
    ).toEqual([{ kind: "ticket_comment", body: "Mobile too?", threads: [] }]);
  });

  it("reads a hand-back as blocked with the agent who is blocked, and a PM's answer the wake carries", () => {
    const unblock = offer("unblock");
    const round = buildWorkPrompt(
      {
        ...unblock,
        context: {
          ...unblock.context,
          feedback: [
            { actor: "sam", from: "agent", kind: "blocked", body: "Stopped: no tone yet." },
          ],
        },
      } as never,
      { resumed: false },
    );

    expect(parsePrompt(round)?.feedback).toEqual([
      { kind: "blocked", actor: "sam", body: "Stopped: no tone yet.", threads: [] },
    ]);

    const assigned = offer("assigned");
    const woken = buildWorkPrompt(
      {
        ...assigned,
        context: {
          ...assigned.context,
          wake: {
            tickets: [
              {
                key: "SHOP-1",
                title: "Add a greeting",
                comments: [
                  { author: "Sam Duarte", at: "2026-01-01T00:00:00Z", body: "Blocked: no tone." },
                  { author: "Pia Novak", at: "2026-01-01T00:01:00Z", body: "Unblocked: friendly" },
                ],
                why: { role: "subject", source: "e1" },
              },
            ],
            prs: [],
            docs: [],
            chats: [],
          },
        },
      } as never,
      { resumed: false },
    );

    expect(parsePrompt(woken)?.unblocked).toBe("friendly");
    expect(
      parsePrompt(woken.replace("> Unblocked: friendly", "> @sam Unblocked: friendly"))?.unblocked,
    ).toBe("friendly");

    expect(
      parsePrompt(woken.replace("> Unblocked: friendly", "> Decision: friendly."))?.unblocked,
    ).toBe("Decision: friendly.");

    expect(parsePrompt(round)?.unblocked).toBeUndefined();
  });

  it("reads the files a requester shared with a chat session", () => {
    const asked = offer("chat");
    asked.workItem.origin = {
      channel: "D1",
      thread: "t1",
      requester: { id: "U1", name: "Ada" },
      direct: true,
      participant: true,
      files: [{ id: "F1", name: "screen.png", mimetype: "image/png", size: 4, url: "u" }],
    };

    const prompt = buildWorkPrompt(asked, {
      resumed: false,
      attachments: [
        {
          name: "screen.png",
          mimetype: "image/png",
          size: 4,
          path: "/scratch/c1/files/1-screen.png",
        },
        {
          name: "movie.mp4",
          mimetype: "video/mp4",
          size: 4,
          skipped: "not an image or a text file",
        },
      ],
    });

    expect(parsePrompt(prompt)?.files).toEqual([
      { path: "/scratch/c1/files/1-screen.png", mimetype: "image/png", name: "screen.png" },
    ]);

    expect(parsePrompt(buildWorkPrompt(offer("chat"), { resumed: false }))?.files).toBeUndefined();
  });
});

describe("latestChatMessage", () => {
  it("reads the message a chat wake carries, from the agent's own prompt", () => {
    const woken = offer("chat");
    const context = woken.context as unknown as Record<string, unknown>;
    context["feedback"] = [
      { actor: "ada.admin", from: "human", kind: "chat", body: "For PR #1, also say goodbye." },
      { actor: "ada.admin", from: "human", kind: "chat", body: "This PR." },
    ];

    expect(latestChatMessage(buildWorkPrompt(woken, { resumed: true }))).toBe("This PR.");
  });

  it("reads the journal's note of a message added to the work, or nothing", () => {
    expect(latestChatMessage("Ada asked in chat (thread T1); added to PR #1:\nAlso say bye.")).toBe(
      "Also say bye.",
    );

    expect(latestChatMessage("No chat here.")).toBeUndefined();
  });

  it("reads which pull requests of the wake are the agent's own", () => {
    const pr = (number: number, yours: boolean) => ({
      ref: `github.acme.example/acme/shop#${number}`,
      number,
      title: `PR ${number}`,
      author: yours ? "sam" : "ada",
      ...(yours ? { yours: true as const } : {}),
      state: "open" as const,
      draft: false,
      ci: "failure" as const,
      failing: ["test"],
      mergeable: "clean" as const,
      unresolvedThreads: 0,
      threads: [],
      stackedBy: [],
      why: { role: "mentioned" as const, source: "chat:D1:1" },
    });

    const base = offer("chat");
    const prompt = buildWorkPrompt(
      {
        ...base,
        context: {
          ...base.context,
          wake: { tickets: [], prs: [pr(3, true), pr(4, false)], docs: [], chats: [] },
        },
      },
      { resumed: false },
    );

    expect(parsePrompt(prompt)?.yours).toEqual([3]);
    expect(parsePrompt(buildWorkPrompt(base, { resumed: false }))).not.toHaveProperty("yours");
  });

  it("reads the agent's own work a chat wake lists, with each item's kind and ticket", () => {
    const base = offer("chat");
    const prompt = buildWorkPrompt(
      {
        ...base,
        context: {
          ...base.context,
          wake: {
            tickets: [],
            prs: [],
            docs: [],
            chats: [],
            work: [
              {
                id: "w1",
                title: "Add it",
                status: "active",
                kind: "assigned",
                ticketKey: "SHOP-4",
              },
              {
                id: "w2",
                title: "merge checks failed",
                status: "queued",
                kind: "merge_checks_failed",
                ticketKey: "SHOP-3",
                pr: "github.acme.example/acme/shop#3",
              },
              { id: "w3", title: "A request", status: "queued" },
            ],
          },
        },
      },
      { resumed: false },
    );

    expect(parsePrompt(prompt)?.work).toEqual([
      { id: "w1", kind: "assigned", on: "SHOP-4", ticket: "SHOP-4", status: "active" },
      {
        id: "w2",
        kind: "merge_checks_failed",
        on: "github.acme.example/acme/shop#3",
        ticket: "SHOP-3",
        status: "queued",
      },
      { id: "w3", kind: "work", status: "queued" },
    ]);

    expect(parsePrompt(buildWorkPrompt(base, { resumed: false }))).not.toHaveProperty("work");
  });
});
