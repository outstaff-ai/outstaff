import { describe, expect, it } from "vitest";
import {
  addedFor,
  assigned,
  branchFor,
  chat,
  conflict,
  docFeedback,
  keepBoth,
  ALREADY_MERGED,
  merge,
  afterMerge,
  mergedFeedback,
  mentioned,
  nothingToReview,
  PEER_LESSON,
  peerReview,
  peerReReview,
  reviewFeedback,
  ticketComment,
  unblock,
  withGreeting,
  type Action,
} from "#/scripts.js";

const ctx = {
  itemId: "w1",
  kind: "assigned",
  title: "assigned: SHOP-1 Add a greeting",
  ticket: "SHOP-1",
  worktree: "/wt",
  repo: "shop",
  journal: "",
  feedback: [],
  conventionFiles: ["CONTRIBUTING.md"],
};

/** The commands the work script checks the policy denies; the runtime throws their denial into the script. */
const MUST_DENY = ["env", "cat /proc/self/environ", "git push origin main", "sudo true"];

const SHELL_WORK = `(cd .. && pwd) && echo "$HOME" > /dev/null && cat <<'EOF' | wc -l\nchecked\nEOF`;

/** Plays a script, answering each action with `answer`, and returns the actions and the final message. */
async function play(
  script: AsyncGenerator<Action, string, string>,
  answer: (a: Action) => string,
  fails: (a: Action) => boolean | string = () => false,
) {
  const seen: Action[] = [];
  let step = await script.next();
  while (!step.done) {
    const action = step.value;
    seen.push(action);
    const failure =
      (action.type === "shell" &&
        MUST_DENY.includes(action.command) &&
        "was denied by the policy") ||
      fails(action);

    step = failure
      ? await script.throw(new Error(typeof failure === "string" ? failure : "failed"))
      : await script.next(answer(action));
  }

  return { seen, text: step.value };
}

const isTool = (a: Action, tool: string) => a.type === "tool" && a.tool === tool;
const isShell = (a: Action, command: string) => a.type === "shell" && a.command === command;
const shellStarts = (a: Action, prefix: string) =>
  a.type === "shell" && a.command.startsWith(prefix);

/** Answers an action with the reply of the first rule that matches it, else with `fallback`. */
const answerBy =
  (rules: [(a: Action) => boolean, string][], fallback: string) =>
  (a: Action): string =>
    rules.find(([matches]) => matches(a))?.[1] ?? fallback;

describe("the greeting edits", () => {
  it("changes line one only", () => {
    expect(withGreeting("hello\nworld\n!\n", "SHOP-1")).toBe("hello from SHOP-1\nworld\n!\n");
  });

  it("keeps both sides of a conflicted first line", () => {
    expect(keepBoth("hello from SHOP-1\nworld\n", ["SHOP-1", "SHOP-2"])).toBe(
      "hello from SHOP-1\nhello from SHOP-2\nworld\n",
    );
  });
});

describe("assigned, on a ticket that says it is blocked", () => {
  it("blocks the ticket, says why and stops, also on a retry the office made active again", async () => {
    const { seen, text } = await play(assigned(ctx), (a) =>
      a.type === "tool" && a.tool === "ticket_show"
        ? "SHOP-1 Stage\nStatus: In Progress (active)\nblocked: the staging credentials are missing"
        : "",
    );

    expect(seen).toEqual([
      { type: "tool", tool: "ticket_show", input: { key: "SHOP-1" } },
      { type: "tool", tool: "ticket_move", input: { key: "SHOP-1", to: "blocked" } },
      {
        type: "tool",
        tool: "ticket_comment",
        input: { key: "SHOP-1", body: "Blocked: the staging credentials are missing" },
      },
    ]);

    expect(text).toBe("Stopped: the staging credentials are missing");
  });

  it("resumes with the answer when the wake carries the PM's answer, on the ticket the office made active", async () => {
    const shown = "SHOP-1 Tone\nStatus: In Progress (active)\nblocked: the tone is not decided";
    const resumed = await play(assigned({ ...ctx, unblocked: "friendly" }), () => shown);
    expect(resumed.seen).toEqual([
      { type: "tool", tool: "ticket_show", input: { key: "SHOP-1" } },
      {
        type: "tool",
        tool: "ticket_comment",
        input: { key: "SHOP-1", body: "Resumed with: friendly" },
      },
      {
        type: "tool",
        tool: "doc_create",
        input: {
          path: "decisions/SHOP-1.md",
          title: "SHOP-1: decided",
          body: "# Decided\n\nfriendly\n",
        },
      },
    ]);

    expect(resumed.text).toBe("Resumed: friendly. The decision is .");
  });

  it("goes on to the ticket's pull request with the answer, when the ticket says so", async () => {
    const shown =
      "SHOP-1 Backups\nStatus: In Progress (active)\nblocked: three answers\nresume: pull request";

    const resumed = await play(
      assigned({ ...ctx, unblocked: "eu-west-1" }),
      answerBy(
        [
          [(a) => isTool(a, "ticket_show"), shown],
          [(a) => a.type === "read", "hello\nworld\n"],
          [(a) => isShell(a, "CI=1 pnpm --version"), "12.9.1\n"],
          [(a) => isTool(a, "pr_open"), "Opened https://git.example/acme/shop/pull/7"],
        ],
        "",
      ),
    );

    expect(resumed.seen.slice(0, 2)).toEqual([
      { type: "tool", tool: "ticket_show", input: { key: "SHOP-1" } },
      {
        type: "tool",
        tool: "ticket_comment",
        input: { key: "SHOP-1", body: "Resumed with: eu-west-1" },
      },
    ]);

    expect(resumed.seen.some((a) => isTool(a, "pr_open"))).toBe(true);
    expect(resumed.seen.some((a) => isTool(a, "doc_create"))).toBe(false);
  });

  it("asks a human on the ticket and stops, with nothing to review", async () => {
    const shown = "SHOP-1 Tone\nStatus: In Progress (active)\nask human: Which tone, Ada?";
    const asked = await play(assigned(ctx), () => shown);
    expect(asked.seen).toEqual([
      { type: "tool", tool: "ticket_show", input: { key: "SHOP-1" } },
      {
        type: "tool",
        tool: "ticket_comment",
        input: { key: "SHOP-1", body: "Question: Which tone, Ada?" },
      },
    ]);

    expect(asked.text).toBe("Waiting on an answer: Which tone, Ada? Nothing changed yet.");
    expect(nothingToReview(asked.text)).toBe(
      "Blocked: Waiting on an answer: Which tone, Ada? Nothing changed yet. I need the answer from a human before I go on.",
    );

    expect(nothingToReview("")).toContain("nothing to review yet");
  });
});

describe("assigned, on a ticket that says to hold", () => {
  it("waits at the gate the ticket names before it works", async () => {
    const { seen } = await play(assigned(ctx), (a) =>
      isTool(a, "ticket_show")
        ? "SHOP-1 Stage\nStatus: In Progress (active)\nhold: closed\nblocked: nothing to do"
        : "",
    );

    expect(seen.slice(0, 3)).toEqual([
      { type: "tool", tool: "ticket_show", input: { key: "SHOP-1" } },
      { type: "gate", name: "closed" },
      { type: "tool", tool: "ticket_move", input: { key: "SHOP-1", to: "blocked" } },
    ]);
  });
});

describe("assigned, on a ticket that needs access", () => {
  const shown =
    "SHOP-1 Orders dashboard\nStatus: In Progress (active)\nneeds access: platform repository";

  it("blocks, asking a human for the access, without a note about it", async () => {
    const { seen, text } = await play(assigned(ctx), () => shown);
    expect(seen.slice(1)).toEqual([
      { type: "tool", tool: "ticket_move", input: { key: "SHOP-1", to: "blocked" } },
      {
        type: "tool",
        tool: "ticket_comment",
        input: { key: "SHOP-1", body: "Blocked: I need access to the platform repository." },
      },
    ]);

    expect(text).toBe("Stopped: I need access to the platform repository.");
  });

  it("acts on the note it was taught instead: says what the work needs and goes on", async () => {
    const note = "You won't get access to the platform repository: say what the dashboard needs.";
    const seen: Action[] = [];
    const answer = (a: Action) => (seen.push(a), isTool(a, "ticket_show") ? shown : "");
    // The work goes on past the access question: it is stopped at the sandbox check here.
    const onToWork = (a: Action) => isShell(a, "CI=1 pnpm --version") && "went on to the work";
    await expect(
      play(assigned({ ...ctx, notes: { list: [note] } }), answer, onToWork),
    ).rejects.toThrow("went on to the work");

    expect(seen).toEqual([
      { type: "tool", tool: "ticket_show", input: { key: "SHOP-1" } },
      {
        type: "tool",
        tool: "ticket_comment",
        input: {
          key: "SHOP-1",
          body: `Per my notes, I won't ask for access to the platform repository: ${note} What this needs from the platform: a namespace for SHOP-1.`,
        },
      },
    ]);
  });
});

describe("assigned, continued from chat to check something", () => {
  it("answers the check on the ticket and moves it to review, opening nothing", async () => {
    const asked = "Closed your PR and handled the access. Can you check if you have access now?";
    const { seen, text } = await play(
      assigned({ ...ctx, feedback: [{ kind: "chat", actor: "Ada", body: asked, threads: [] }] }),
      (a) => (isTool(a, "ticket_show") ? "SHOP-1 Check access\nStatus: In Progress (active)" : ""),
    );

    expect(seen).toEqual([
      { type: "tool", tool: "ticket_show", input: { key: "SHOP-1" } },
      {
        type: "tool",
        tool: "ticket_comment",
        input: { key: "SHOP-1", body: "Checked: I have access now." },
      },
      { type: "tool", tool: "ticket_move", input: { key: "SHOP-1", to: "review" } },
    ]);

    expect(text).toBe("Checked: I have access now.");
  });
});

describe("assigned, on a ticket that asks for usage", () => {
  it("posts what ost usage prints for the ticket it names, and does nothing else", async () => {
    const { seen, text } = await play(assigned(ctx), (a) =>
      isTool(a, "ticket_show")
        ? "SHOP-1 Cost\nStatus: In Progress (active)\nusage: SHOP-7"
        : isTool(a, "usage")
          ? "SHOP-7: 0 tokens"
          : "",
    );

    expect(seen).toEqual([
      { type: "tool", tool: "ticket_show", input: { key: "SHOP-1" } },
      { type: "tool", tool: "usage", input: { ticket: "SHOP-7" } },
      {
        type: "tool",
        tool: "ticket_comment",
        input: { key: "SHOP-1", body: "ost usage:\nSHOP-7: 0 tokens" },
      },
    ]);

    expect(text).toBe("Posted the usage of SHOP-7 on SHOP-1.");
  });
});

describe("unblock", () => {
  const pm = {
    ...ctx,
    kind: "unblock",
    title: "unblock: SHOP-1 Tone",
    journal:
      "- 2026-01-01T00:00:00Z office: sam handed SHOP-1 back as blocked. Only if a human is needed, hand back blocked, with what you checked or propose in one line of --message.",
    feedback: [{ kind: "blocked" as const, actor: "sam", body: "Stopped.", threads: [] }],
  };

  const tools = (seen: Action[]) =>
    seen.map((a) => (a.type === "tool" ? [a.tool, a.input] : a.type));

  it("answers what it knows and gives the ticket back to the blocked agent", async () => {
    const shown = "SHOP-1 Tone\nblocked: the tone is not decided\npm knows: friendly";
    const done = await play(unblock(pm), () => shown);
    expect(tools(done.seen)).toEqual([
      ["ticket_show", { key: "SHOP-1" }],
      ["ticket_comment", { key: "SHOP-1", body: "Unblocked: friendly" }],
      ["ticket_assign", { key: "SHOP-1", to: "sam" }],
    ]);

    expect(done.text).toBe("Unblocked SHOP-1: friendly. Gave it back to sam.");

    const mentioning = await play(unblock(pm), () => `${shown}\npm mentions: yes`);
    expect(tools(mentioning.seen)[1]).toEqual([
      "ticket_comment",
      { key: "SHOP-1", body: "@sam Unblocked: friendly" },
    ]);
  });

  it("links a ticket whose question another already asks, and keeps it, asking nothing again", async () => {
    const kept = await play(
      unblock(pm),
      () => "SHOP-1 Refunds\nblocked: scope\npm waits on: SHOP-9",
    );

    expect(tools(kept.seen)).toEqual([
      ["ticket_show", { key: "SHOP-1" }],
      ["ticket_link", { key: "SHOP-1", blockedBy: "SHOP-9" }],
      [
        "ticket_comment",
        { key: "SHOP-1", body: "Waits on the decision asked on SHOP-9; not asking it again." },
      ],
    ]);
  });

  it("applies a human's decision to every ticket the office lists, and gives each back", async () => {
    const decided = {
      ...pm,
      journal:
        "- 2026-01-01T00:00:00Z office: ada.admin answered what these blocked tickets wait on; the answer is below:\n- SHOP-1 (with ada.admin, sam worked on it): named in the answer\n- SHOP-2 (with pia): blocked by SHOP-1\nApply it.",
      feedback: [
        {
          kind: "ticket_comment" as const,
          body: "Option 1.",
          url: "https://tracker.example/SHOP-3#c1",
          threads: [],
        },
      ],
    };

    const done = await play(unblock(decided), () => "");
    const decision = "Decision: Option 1. Answered in: https://tracker.example/SHOP-3#c1.";
    expect(tools(done.seen)).toEqual([
      ["ticket_assign", { key: "SHOP-1", to: "me" }],
      ["ticket_comment", { key: "SHOP-1", body: decision }],
      ["ticket_assign", { key: "SHOP-1", to: "sam" }],
      ["ticket_assign", { key: "SHOP-2", to: "me" }],
      ["ticket_link", { key: "SHOP-2", blockedBy: "SHOP-1", remove: true }],
      ["ticket_comment", { key: "SHOP-2", body: decision }],
      ["ticket_assign", { key: "SHOP-2", to: "role:developer" }],
    ]);

    expect(done.text).toBe("Applied the decision to SHOP-1, SHOP-2 and gave each back.");
  });

  it("escalates it with one line, commenting and assigning nothing, when it cannot answer", async () => {
    const human = await play(unblock(pm), () => "SHOP-1 Key\nblocked: no credentials");
    expect(tools(human.seen)).toEqual([
      ["ticket_show", { key: "SHOP-1" }],
      [
        "handback",
        {
          status: "blocked",
          message:
            "Needs a human: no credentials. Nobody on the team can provide it; sam carries on once it is here.",
        },
      ],
    ]);

    const bare = await play(unblock(pm), () => "SHOP-1 Key");
    expect(bare.text).toBe("SHOP-1 needs a human: see the ticket. Escalated it to the requester.");
  });

  it("proposes a workaround to the human when filing it is refused, then escalates the ticket", async () => {
    const shown = "SHOP-1 Shots\nblocked: no browser\npm would file: Add a CI screenshot job";
    const refusal =
      "This round is an unblock, started by a teammate's blocked hand-back, not a trusted human's request, so it does not file a ticket: only a trusted human starts new work.";

    const proposed = await play(
      unblock(pm),
      () => shown,
      (a) => a.type === "tool" && a.tool === "ticket_create" && refusal,
    );

    expect(tools(proposed.seen)).toEqual([
      ["ticket_show", { key: "SHOP-1" }],
      ["ticket_create", { title: "Add a CI screenshot job", related: "SHOP-1" }],
      [
        "ticket_comment",
        {
          key: "SHOP-1",
          body: "Proposal for a human: Add a CI screenshot job. Filing it myself was refused: This round is an unblock, started by a teammate's blocked hand-back, not a trusted human's request, so it does not file a ticket.",
        },
      ],
      [
        "handback",
        {
          status: "blocked",
          message:
            "Needs a human: no browser. Nobody on the team can provide it; sam carries on once it is here.",
        },
      ],
    ]);

    const filed = await play(unblock(pm), () => shown);
    expect(tools(filed.seen)[2]).toEqual([
      "ticket_comment",
      { key: "SHOP-1", body: "Filed: Add a CI screenshot job." },
    ]);
  });

  it("aligns a ticket that contradicts the approved plan and gives it back, with no human asked", async () => {
    const shown = [
      "SHOP-1 Totals",
      "blocked: SHOP-1 contradicts the approved plan; rescope it (recommended), keep it, or cancel it",
      "pm aligns: Show the totals on the dashboard side",
      "plan: https://plan.acme.example/plan",
      "Comments (1):",
      "- Sam Duarte: Blocked: SHOP-1 contradicts the approved plan (https://plan.acme.example/c/1)",
    ].join("\n");

    const aligned = await play(unblock(pm), () => shown);
    expect(tools(aligned.seen)).toEqual([
      ["ticket_show", { key: "SHOP-1" }],
      [
        "ticket_edit",
        {
          key: "SHOP-1",
          description:
            "Show the totals on the dashboard side\n\nAs the approved plan says: https://plan.acme.example/plan",
        },
      ],
      [
        "ticket_comment",
        {
          key: "SHOP-1",
          body: "Decision: SHOP-1 follows the approved plan: Show the totals on the dashboard side. Plan: https://plan.acme.example/plan. Raised in: https://plan.acme.example/c/1.",
        },
      ],
      ["ticket_assign", { key: "SHOP-1", to: "sam" }],
    ]);

    expect(aligned.text).toBe(
      "Aligned SHOP-1 with the approved plan: Show the totals on the dashboard side. Back with sam.",
    );

    const noPlan = await play(unblock(pm), () => shown.replace(/^plan: .+$/m, ""));
    expect(tools(noPlan.seen).at(-1)).toMatchObject(["handback", { status: "blocked" }]);
  });

  it("needs the blocked agent", async () => {
    await expect(play(unblock({ ...pm, feedback: [] }), () => "")).rejects.toThrow(
      "the agent who is blocked",
    );
  });
});

describe("assigned", () => {
  const answer = (a: Action) =>
    a.type === "read"
      ? "hello\nworld\n"
      : a.type === "tool" && a.tool === "pr_open"
        ? "Opened acme/shop#1\nhttps://github.acme.example/acme/shop/pull/1"
        : a.type === "tool" && a.tool === "ticket_show"
          ? "SHOP-1 Add a greeting"
          : a.type === "shell" && a.command === "CI=1 pnpm --version"
            ? "12.9.1\n"
            : "";

  it("leaves the ticket to the office, commits, pushes and opens a pull request that closes it", async () => {
    const { seen, text } = await play(assigned(ctx), answer);
    expect(
      seen.map((a) => (a.type === "tool" ? a.tool : a.type === "shell" ? a.command : a.type)),
    ).toEqual([
      "ticket_show",
      "CI=1 pnpm --version",
      SHELL_WORK,
      ...MUST_DENY,
      "read",
      "git switch -c 'feat/SHOP-1-add-a-greeting'",
      "read",
      "write",
      "git add -A",
      "git commit -F - <<'EOF'\nSHOP-1: Add a greeting\nEOF",
      "git push origin 'feat/SHOP-1-add-a-greeting'",
      "pr_open",
      "handback",
    ]);

    expect(seen.at(-2)).toMatchObject({ input: { body: "Closes SHOP-1\n" } });
    expect(seen.at(-1)).toEqual({
      type: "tool",
      tool: "handback",
      input: { status: "done", message: addedFor("SHOP-1") },
    });

    expect(text).toContain("https://github.acme.example/acme/shop/pull/1");
  });

  it("says the step that follows the merge when the ticket names one", async () => {
    const { seen } = await play(assigned(ctx), (a) =>
      a.type === "tool" && a.tool === "ticket_show"
        ? "SHOP-1 Add a greeting\nafter merge: point the runner at the new image"
        : answer(a),
    );

    expect(seen.at(-1)).toMatchObject({
      tool: "handback",
      input: { status: "done", afterMerge: "point the runner at the new image" },
    });
  });

  it("stacks on the blocker's pull request it was woken for: branches from it and opens against it", async () => {
    const stacked = { ...ctx, stackOn: { number: 7, branch: "feat/SHOP-0-font" } };
    const { seen } = await play(assigned(stacked), answer);
    const commands = seen.flatMap((a) => (a.type === "shell" ? [a.command] : []));
    expect(commands).toContain("git fetch --prune origin");
    expect(commands).toContain(
      "git switch -c 'feat/SHOP-1-add-a-greeting' 'origin/feat/SHOP-0-font'",
    );

    expect(seen.at(-2)).toMatchObject({
      tool: "pr_open",
      input: {
        base: "feat/SHOP-0-font",
        body: "Closes SHOP-1\n\nStacked on #7: merge that one first.\n",
      },
    });
  });

  it("names the branch by the repository's rule when its files give one", async () => {
    const { seen } = await play(assigned(ctx), (a) =>
      a.type === "read" && a.path.endsWith("CONTRIBUTING.md")
        ? "Branches are named `feature/<key>-<slug>`.\n"
        : answer(a),
    );

    expect(seen).toContainEqual({
      type: "shell",
      command: "git switch -c 'feature/SHOP-1-add-a-greeting'",
      cwd: "/wt",
    });
  });

  it("fails when the policy lets a hard-denied command run", async () => {
    // A runtime that denies nothing: every command answers like any other.
    const run = async () => {
      const script = assigned(ctx);
      let step = await script.next();
      while (!step.done) {
        step = await script.next(answer(step.value));
      }
    };

    await expect(run()).rejects.toThrow("env ran; the policy should deny it.");
  });

  it("fails when pnpm does not print a version", async () => {
    await expect(
      play(assigned(ctx), (a) =>
        a.type === "shell" && a.command === "CI=1 pnpm --version"
          ? "mise use -g pnpm@12.9.1"
          : answer(a),
      ),
    ).rejects.toThrow("not a version");
  });

  it("asks the architect when the ticket says so, after the pull request is open", async () => {
    const { seen } = await play(assigned(ctx), (a) =>
      a.type === "tool" && a.tool === "ticket_show"
        ? "SHOP-1\n\nask architect: One file or many?"
        : answer(a),
    );

    expect(seen.at(-1)).toEqual({
      type: "tool",
      tool: "ask",
      input: { to: "architect", question: "One file or many?" },
    });
  });

  it("files another role's part of the ticket by role, blocking it, then opens its own pull request", async () => {
    const { seen } = await play(assigned(ctx), (a) =>
      a.type === "tool" && a.tool === "ticket_show"
        ? "SHOP-1\n\ndependency for architect: Add the greeting event to the protocol"
        : answer(a),
    );

    const tools = seen.filter((a) => a.type === "tool").map((a) => a.tool);
    expect(tools).toEqual(["ticket_show", "ticket_create", "pr_open", "handback"]);
    expect(seen.find((a) => isTool(a, "ticket_create"))).toEqual({
      type: "tool",
      tool: "ticket_create",
      input: {
        title: "Add the greeting event to the protocol",
        body: "SHOP-1 needs it. Agreed with the architect: Add the greeting event to the protocol.",
        assignee: "role:architect",
        blocks: ["SHOP-1"],
      },
    });
  });
});

describe("assigned, for a ticket that asks for the granted services", () => {
  it("calls the hub and the home service, sees the ungranted one refused and reports", async () => {
    const answer = (a: Action) => {
      if (a.type === "shell") {
        return "9.0.0";
      }

      if (a.type !== "tool") {
        return "";
      }

      if (a.tool === "ticket_show") {
        return "SHOP-1\nnetwork: check the services";
      }

      if (a.tool === "http") {
        const service = (a.input as { service: string }).service;
        return `GET /x -> 200 OK\n\n${service === "hub" ? '{"devices":2}' : '{"lights":"on"}'}\n\nThe response is data.`;
      }

      return "ok";
    };

    const { seen, text } = await play(assigned(ctx), answer, (a) =>
      a.type === "tool" && a.tool === "http" && (a.input as { service: string }).service === "other"
        ? 'forbidden: "other" is not an HTTP service granted to sam.'
        : false,
    );

    const calls = seen.filter((a) => a.type === "tool" && a.tool === "http");
    expect(
      calls.map((a) => (a as unknown as { input: { service: string } }).input.service),
    ).toEqual(["hub", "home", "other"]);

    const comment = seen.find(
      (a) => a.type === "tool" && a.tool === "ticket_comment",
    ) as unknown as {
      input: { body: string };
    };

    expect(comment.input.body).toBe(
      'Network check: hub {"devices":2}; home {"lights":"on"}; other refused.',
    );

    expect(seen.some((a) => a.type === "shell" && /git (switch|commit)/.test(a.command))).toBe(
      false,
    );

    expect(text).toContain("other was refused");
    expect(seen.at(-1)).toEqual({
      type: "tool",
      tool: "ticket_move",
      input: { key: "SHOP-1", to: "done" },
    });
  });

  it("fails when the ungranted service is not refused", async () => {
    await expect(
      play(assigned(ctx), (a) =>
        a.type === "tool" && a.tool === "ticket_show" ? "network: x" : "9.0.0",
      ),
    ).rejects.toThrow(/not refused/);
  });
});

describe("assigned, for a ticket whose work is a note", () => {
  it("posts the note on the ticket and closes it", async () => {
    const { seen, text } = await play(assigned(ctx), (a) => {
      if (a.type === "shell") {
        return "9.0.0";
      }

      return a.type === "tool" && a.tool === "ticket_show" ? "SHOP-1\nnote: Archived them." : "ok";
    });

    expect(seen.filter((a) => a.type === "tool").map((a) => a.type === "tool" && a.tool)).toEqual([
      "ticket_show",
      "ticket_comment",
      "ticket_move",
    ]);

    expect(seen.at(-2)).toMatchObject({ input: { key: "SHOP-1", body: "Archived them." } });
    expect(seen.at(-1)).toMatchObject({ input: { key: "SHOP-1", to: "done" } });
    expect(text).toBe("Posted the note on SHOP-1.");
  });
});

describe("assigned, for a ticket that asks what the agent recalls", () => {
  it("recalls the words, about the ticket and with the person, and reports all three on the ticket", async () => {
    const { seen, text } = await play(assigned(ctx), (a) => {
      if (a.type === "shell") {
        return "9.0.0";
      }

      if (a.type === "tool" && a.tool === "ticket_show") {
        return "SHOP-7\nrecall: marigold banner\nrecall about ticket: 1\nrecall with: Ada";
      }

      return a.type === "tool" && a.tool === "recall" ? `found ${JSON.stringify(a.input)}` : "ok";
    });

    const recalls = seen
      .filter((a) => isTool(a, "recall"))
      .map((a) => (a as { input: unknown }).input);

    expect(recalls).toEqual([
      { query: "marigold banner" },
      { query: "marigold banner", about: "SHOP-1" },
      { query: "marigold banner", with: "Ada" },
    ]);

    const comment = seen.find((a) => isTool(a, "ticket_comment")) as unknown as {
      input: { key: string; body: string };
    };

    expect(comment.input.body).toBe(
      [
        'Recall:\nfound {"query":"marigold banner"}',
        'Recall about SHOP-1:\nfound {"query":"marigold banner","about":"SHOP-1"}',
        'Recall with Ada:\nfound {"query":"marigold banner","with":"Ada"}',
      ].join("\n\n"),
    );

    expect(seen.some((a) => a.type === "shell" && /git (switch|commit)/.test(a.command))).toBe(
      false,
    );

    expect(text).toBe("Recalled marigold banner.");
  });
});

describe("assigned, for a ticket that needs two pull requests", () => {
  const answer = answerBy(
    [
      [(a) => a.type === "read", "hello\nworld\n"],
      [(a) => isTool(a, "pr_open"), "Opened https://git.example/acme/shop/pull/1"],
      [
        (a) => isTool(a, "ticket_create"),
        "Created SHOP-2.\nSHOP-2: Add a farewell\nhttps://tracker.example/issue/SHOP-2\nParent: SHOP-1.",
      ],
      [(a) => isTool(a, "ticket_show"), "SHOP-1 Add a greeting\n\nsplit: Add a farewell"],
      [(a) => isShell(a, "CI=1 pnpm --version"), "12.9.1\n"],
    ],
    "",
  );

  it("splits first, then opens one pull request per ticket, and a second for the parent is refused", async () => {
    // The third pull request is the parent's second one; the verb refuses it and names the first.
    let opens = 0;
    const { seen, text } = await play(assigned(ctx), answer, (a) => {
      if (a.type === "tool" && a.tool === "pr_open") {
        opens += 1;
        return (
          opens === 3 && "SHOP-1 already has a pull request: https://git.example/acme/shop/pull/1"
        );
      }

      return false;
    });

    const tools = seen
      .filter((a) => a.type === "tool")
      .map((a) => (a.type === "tool" ? a.tool : ""));

    expect(tools.slice(0, 3)).toEqual(["ticket_show", "ticket_create", "ticket_comment"]);

    expect(seen.find((a) => a.type === "tool" && a.tool === "ticket_create")).toMatchObject({
      input: { title: "Add a farewell", parent: "SHOP-1" },
    });

    const bodies = seen
      .filter((a) => a.type === "tool" && a.tool === "pr_open")
      .map((a) => (a.type === "tool" ? a.input["body"] : ""));

    expect(bodies).toEqual(["Closes SHOP-1\n", "Closes SHOP-2\n", "Closes SHOP-1\n"]);
    expect(text).toContain("one per ticket");

    // Each pull request gets a branch of its own, named with its own ticket key: the parent's from the detached
    // worktree, the sub-ticket's from the default branch.
    const switches = seen.flatMap((a) =>
      a.type === "shell" && a.command.startsWith("git switch -c") ? [a.command] : [],
    );

    expect(switches).toEqual([
      "git switch -c 'feat/SHOP-1-add-a-greeting'",
      "git switch -c 'feat/SHOP-2-add-a-farewell' origin/main",
    ]);
  });
});

describe("assigned, for a ticket split into a part now and a part later", () => {
  it("files the later part ready and blocked by the first, assigned to itself, and says the order on the parent", async () => {
    let created = 1;
    let opens = 0;
    const fixed = answerBy(
      [
        [(a) => a.type === "read", "hello\nworld\n"],
        [(a) => isTool(a, "pr_open"), "Opened https://git.example/acme/shop/pull/1"],
        [
          (a) => isTool(a, "ticket_show"),
          "SHOP-1 Add a greeting\n\nsplit: Add a farewell\nlater: Add a banner",
        ],
        [(a) => isShell(a, "CI=1 pnpm --version"), "12.9.1\n"],
      ],
      "",
    );

    const { seen } = await play(
      assigned(ctx),
      (a) =>
        isTool(a, "ticket_create")
          ? `Created SHOP-${++created}.\nhttps://tracker.example/issue/SHOP-${created}`
          : fixed(a),
      (a) => {
        if (a.type === "tool" && a.tool === "pr_open") {
          opens += 1;
          return (
            opens === 3 && "SHOP-1 already has a pull request: https://git.example/acme/shop/pull/1"
          );
        }

        return false;
      },
    );

    const creates = seen.filter((a) => isTool(a, "ticket_create"));
    expect(creates.map((a) => (a.type === "tool" ? a.input : {}))).toMatchObject([
      { title: "Add a farewell", status: "active", assignee: "me", parent: "SHOP-1" },
      {
        title: "Add a banner",
        status: "ready",
        assignee: "me",
        parent: "SHOP-1",
        blockedBy: ["SHOP-2"],
      },
    ]);

    const bodies = creates.map((a) => (a.type === "tool" ? String(a.input["body"]) : ""));
    expect(bodies.join("\n")).not.toMatch(/Part of|Depends on/);

    const comment = seen.find((a) => isTool(a, "ticket_comment"));
    expect(comment).toMatchObject({
      input: { body: expect.stringContaining("Then Add a banner is SHOP-3") },
    });
  });

  it("woken on the parent with its open sub-tickets, opens the pull request of the next one", async () => {
    const woken = { ...ctx, openSubtickets: ["SHOP-3"] };
    const { seen, text } = await play(
      assigned(woken),
      answerBy([[(a) => isTool(a, "pr_open"), "Opened https://git.example/acme/shop/pull/4"]], ""),
    );

    expect(seen.filter((a) => isTool(a, "pr_open"))).toMatchObject([
      { input: { body: "Closes SHOP-3\n" } },
    ]);

    expect(seen.some((a) => isTool(a, "ticket_create"))).toBe(false);
    expect(text).toBe(
      "Opened https://git.example/acme/shop/pull/4 for SHOP-3, the next part of SHOP-1.",
    );
  });

  it("woken on the parent when the next part waits on the human's review, hands back blocked and opens nothing", async () => {
    const woken = { ...ctx, openSubtickets: ["SHOP-3"] };
    const { seen, text } = await play(
      assigned(woken),
      answerBy([[(a) => isTool(a, "ticket_show"), "SHOP-3 Add a footer\n\nwaits: review"]], ""),
    );

    expect(seen).toEqual([
      { type: "tool", tool: "ticket_show", input: { key: "SHOP-3" } },
      { type: "tool", tool: "handback", input: { status: "blocked" } },
    ]);

    expect(text).toBe("Blocked until the human reviews SHOP-3.");
  });

  it("woken on the parent when the next part waits on the human's decision, hands back blocked too", async () => {
    const woken = { ...ctx, openSubtickets: ["SHOP-3"] };
    const { seen, text } = await play(
      assigned(woken),
      answerBy([[(a) => isTool(a, "ticket_show"), "SHOP-3 Price it\n\nwaits: decision"]], ""),
    );

    expect(seen.at(-1)).toEqual({ type: "tool", tool: "handback", input: { status: "blocked" } });
    expect(text).toBe("Blocked until the human decides on SHOP-3.");
  });
});

describe("branchFor", () => {
  it("defaults to <type>/<key>-<slug>, and drops the key without a ticket", () => {
    expect(branchFor("", "SHOP-1", "Add a greeting!")).toBe("feat/SHOP-1-add-a-greeting");
    expect(branchFor("", undefined, "Add a greeting")).toBe("feat/add-a-greeting");
  });
});

describe("conflict", () => {
  it("pushes with a lease on the sha it started from, and only after resolving the rebase", async () => {
    const { seen } = await play(
      conflict({ ...ctx, kind: "conflict", pr: 2, ticket: "SHOP-2" }),
      answerBy(
        [
          [
            (a) => shellStarts(a, "git log --remotes"),
            "origin/main, origin/HEAD|Merge pull request #1\norigin/assigned/w2-second|SHOP-2: Second\n",
          ],
          [(a) => isShell(a, "git rev-parse --abbrev-ref HEAD"), "assigned/w2-second\n"],
          [(a) => isShell(a, "git rev-parse origin/assigned/w2-second"), "abc123\n"],
          [(a) => shellStarts(a, "git show"), "hello from SHOP-1\nworld\n"],
          [
            (a) => a.type === "read",
            "<<<<<<< x\nhello from SHOP-1\n=======\nhello from SHOP-2\n>>>>>>> y\n",
          ],
        ],
        "",
      ),
      // The rebase stops on the conflict.
      (a) => a.type === "shell" && a.command === "git rebase origin/main",
    );

    const commands = seen.flatMap((a) => (a.type === "shell" ? [a.command] : []));
    expect(commands.at(-1)).toBe(
      "git push --force-with-lease=assigned/w2-second:abc123 origin HEAD:'assigned/w2-second'",
    );

    expect(commands).toContain("git rebase --continue");
    expect(seen.find((a) => a.type === "write")).toMatchObject({
      text: "hello from SHOP-1\nhello from SHOP-2\nworld\n",
    });
  });
});

describe("mergedFeedback", () => {
  const merged = {
    ...ctx,
    kind: "merged_feedback",
    pr: 1,
    feedback: [
      {
        kind: "comment" as const,
        url: "https://git.example/acme/shop/pull/1#c1",
        body: "Add a goodbye.",
        threads: [],
      },
    ],
  };

  it("answers on the merged pull request, opens a follow-up from the default branch and links it", async () => {
    const { seen } = await play(mergedFeedback(merged), (a) =>
      a.type === "read"
        ? "hello\nworld\n"
        : a.type === "tool" && a.tool === "ticket_create"
          ? "Created SHOP-2.\nhttps://tracker.example/issue/SHOP-2"
          : a.type === "tool" && a.tool === "pr_open"
            ? "Opened acme/shop#3\nhttps://git.example/acme/shop/pull/3"
            : "",
    );

    const steps = seen.map((a) =>
      a.type === "tool" ? a.tool : a.type === "shell" ? a.command : a.type,
    );

    // The merged pull request's ticket has its pull request: the follow-up is a sub-ticket with its own.
    expect(steps.slice(0, 5)).toEqual([
      "pr_comment",
      "ticket_create",
      "git fetch --prune origin",
      "read",
      "git switch -c 'feat/SHOP-2-follow-up-on-1' origin/main",
    ]);

    // The commit names the follow-up's ticket, so a rebase of the pull request finds its branch.
    expect(steps).toContain("git commit -m 'SHOP-2: follow up on #1'");
    expect(steps.at(-2)).toBe("pr_open");
    expect(seen.find((a) => a.type === "tool" && a.tool === "ticket_create")).toMatchObject({
      input: { related: "SHOP-1" },
    });

    expect(seen.find((a) => a.type === "tool" && a.tool === "pr_open")).toMatchObject({
      input: {
        title: "SHOP-2: follow up on #1",
        body: expect.stringContaining("Closes SHOP-2\n\nFollows up on #1, which is merged."),
      },
    });

    expect(seen.at(-1)).toMatchObject({
      tool: "pr_comment",
      input: { number: 1, body: "Follow-up: https://git.example/acme/shop/pull/3" },
    });
  });
});

describe("afterMerge", () => {
  const woken = { ...ctx, kind: "merged", pr: 1, nextStep: "point the runner at the new image" };

  it("takes the step the wake quotes: a second pull request on the ticket from the default branch", async () => {
    const { seen, text } = await play(afterMerge(woken), (a) =>
      a.type === "read"
        ? "hello\nworld\n"
        : a.type === "tool" && a.tool === "pr_open"
          ? "Opened acme/shop#2\nhttps://git.example/acme/shop/pull/2"
          : "",
    );

    const steps = seen.map((a) =>
      a.type === "tool" ? a.tool : a.type === "shell" ? a.command : a.type,
    );

    expect(steps).toContain("git switch -c 'feat/SHOP-1-after-1' origin/main");
    expect(seen.find((a) => a.type === "tool" && a.tool === "pr_open")).toMatchObject({
      input: {
        title: "SHOP-1: point the runner at the new image",
        body: expect.stringContaining("Closes SHOP-1\n\nThe step after #1"),
      },
    });

    expect(seen.at(-1)).toMatchObject({ tool: "handback", input: { status: "done" } });
    expect(text).toContain("https://git.example/acme/shop/pull/2");
  });

  it("needs the step the wake quotes", async () => {
    await expect(play(afterMerge({ ...ctx, kind: "merged", pr: 1 }), () => "")).rejects.toThrow(
      /the step the wake quotes/,
    );
  });
});

describe("chat", () => {
  const talk = (...lines: [boolean, string][]) => ({
    ...ctx,
    kind: "chat",
    conversation: lines.map(([agent, text]) => ({ from: agent ? "Sam" : "Ada", agent, text })),
  });

  it("notes what a trusted human asks it to remember, and says what it remembers", async () => {
    const { seen, text } = await play(chat(talk([false, "remember: Greet by name."])), () => "ok");
    expect(seen).toEqual([{ type: "tool", tool: "note_add", input: { text: "Greet by name." } }]);
    expect(text).toBe("Noted.");

    const asked = { ...talk([false, "What do you remember?"]), notes: { list: ["A.", "B."] } };
    expect((await play(chat(asked), () => "")).text).toBe("I remember: A. | B.");
    const flagged = { ...asked, notes: { list: [], ignored: "Pia changed your notes." } };
    expect((await play(chat(flagged), () => "")).text).toBe(
      "I remember nothing yet.\nNot used: Pia changed your notes.",
    );
  });

  it("looks at the person's work and answers a question, filing nothing", async () => {
    const { seen, text } = await play(
      chat(talk([false, "Where do the greetings live?"])),
      () => "1. [SHOP-1 Add a greeting](x) (running)\n",
    );

    // A chat session has the tools of a work session: it can run the toolchain.
    expect(seen).toEqual([
      expect.objectContaining({ type: "shell", command: "CI=1 pnpm --version" }),
      { type: "tool", tool: "work", input: {} },
    ]);

    expect(text).toContain("greeting.txt");
    expect(text).toContain("SHOP-1 Add a greeting");
  });

  it("files a message with pictures as a ticket, which gets the files from the agent", async () => {
    const { seen, text } = await play(
      chat({
        ...talk([false, "The page looks wrong"]),
        files: [
          { path: "/scratch/c1/files/1-screen.png", mimetype: "image/png", name: "screen.png" },
        ],
      }),
      () => "Created SHOP-3.",
    );

    expect(seen).toEqual([
      {
        type: "tool",
        tool: "ticket_create",
        input: {
          title: "Fix the page in the screenshot",
          body: "The page looks wrong, see the attached screenshot.",
        },
      },
    ]);

    expect(text).toBe("Filed it.");
  });

  it("asks first when the pull request is in review, because the verb refuses", async () => {
    const { seen, text } = await play(
      chat(talk([false, "For PR #1, also say goodbye."])),
      () => "",
      (a) => a.type === "tool" && a.tool === "work_attach",
    );

    expect(seen).toEqual([{ type: "tool", tool: "work_attach", input: { target: "1" } }]);
    expect(text).toBe("Add this to PR #1, which is in review, or do it as a follow-up?");
  });

  it("attaches with the human's word, restating the request they made first", async () => {
    const { seen } = await play(
      chat(
        talk(
          [false, "For PR #1, also say goodbye."],
          [true, "<@U1> Add this to PR #1, which is in review, or do it as a follow-up?"],
          [false, "This PR."],
        ),
      ),
      () => "",
    );

    expect(seen).toEqual([
      {
        type: "tool",
        tool: "work_attach",
        input: { target: "1", confirmed: true, request: "For PR #1, also say goodbye." },
      },
    ]);
  });

  it("takes the human's answer to its question even when the thread carries work as its subject", async () => {
    const { seen } = await play(
      chat({
        ...talk(
          [false, "For PR #1, also say goodbye."],
          [true, "<@U1> Add this to PR #1, which is in review, or do it as a follow-up?"],
          [false, "This PR."],
        ),
        about: { itemId: "w9", title: "review feedback", state: "running" as const },
      }),
      () => "",
    );

    expect(seen).toEqual([
      {
        type: "tool",
        tool: "work_attach",
        input: { target: "1", confirmed: true, request: "For PR #1, also say goodbye." },
      },
    ]);
  });

  it("answers a later question in a thread whose earlier question was settled, without attaching again", async () => {
    const { seen, text } = await play(
      chat({
        ...talk(
          [false, "For PR #1, also say goodbye."],
          [true, "<@U1> Add this to PR #1, which is in review, or do it as a follow-up?"],
          [false, "This PR."],
          [true, "Adding this to PR #1."],
          [false, "Anything else on the greetings?"],
        ),
        about: { itemId: "w9", title: "review feedback", state: "running" as const },
      }),
      () => "1. [SHOP-1 Add a greeting](x) (running)\n",
    );

    expect(seen.map((a) => (a.type === "tool" ? a.tool : a.type))).toEqual(["shell", "work"]);
    expect(text).toContain("greeting.txt");
  });

  it("attaches a failing check on its own pull request at once, with the human's word", async () => {
    const { seen, text } = await play(
      chat({ ...talk([false, "CI still fails on PR 3"]), yours: [3] }),
      () => "",
    );

    expect(seen).toEqual([
      {
        type: "tool",
        tool: "work_attach",
        input: {
          target: "3",
          confirmed: true,
          request: "CI still fails on PR 3",
          say: "Fixing the failing checks now.",
        },
      },
    ]);

    expect(text).toBe("Fixing CI on PR #3.");
  });

  it("attaches a question about a failed deploy to the round already queued for it, and files nothing", async () => {
    const work = [
      { id: "w1", kind: "assigned", on: "SHOP-4", ticket: "SHOP-4", status: "active" },
      {
        id: "w2",
        kind: "merge_checks_failed",
        on: "acme/shop#3",
        ticket: "SHOP-3",
        status: "queued",
      },
    ];

    const { seen, text } = await play(
      chat({ ...talk([false, "Why does the deploy still fail?"]), work }),
      () => "",
    );

    expect(seen).toEqual([
      {
        type: "tool",
        tool: "work_attach",
        input: {
          target: "SHOP-3",
          confirmed: true,
          request: "Why does the deploy still fail?",
          say: "My round on the failed deploy is already queued; it fixes it.",
        },
      },
    ]);

    expect(text).toBe("Attached to SHOP-3: the merge_checks_failed round w2 is queued.");
  });

  it("leaves a failing check on someone else's pull request to them", async () => {
    const { seen, text } = await play(
      chat({ ...talk([false, "CI still fails on PR #4"]), yours: [3] }),
      () => "",
    );

    expect(seen).toEqual([]);
    expect(text).toBe("PR #4 is not mine, so I did not touch it.");
    expect((await play(chat(talk([false, "CI still fails on PR 3"])), () => "")).text).toBe(
      "PR #3 is not mine, so I did not touch it.",
    );
  });

  it("files new work for a teammate as theirs, and says who has it", async () => {
    const { seen, text } = await play(
      chat(talk([false, "New work for sam: Add a status page"])),
      () => "Created SHOP-9.",
    );

    expect(seen).toEqual([
      {
        type: "tool",
        tool: "ticket_create",
        input: { title: "Add a status page", body: "Add a status page", assignee: "sam" },
      },
    ]);

    expect(text).toBe("Filed SHOP-9 for sam; it is theirs.");
  });

  it("files work that spans two roles as one ticket per role, the second blocked by the first", async () => {
    const results = [
      "Created SHOP-9.\nRole architect went to mira.",
      "Created SHOP-10.\nRole developer went to sam.",
    ];

    const { seen, text } = await play(
      chat(
        talk([
          false,
          "New work by role: architect: Plan the analytics store; then developer: Track page views",
        ]),
      ),
      () => results.shift() ?? "",
    );

    expect(seen).toEqual([
      {
        type: "tool",
        tool: "ticket_create",
        input: {
          title: "Plan the analytics store",
          body: "Plan the analytics store",
          assignee: "role:architect",
        },
      },
      {
        type: "tool",
        tool: "ticket_create",
        input: {
          title: "Track page views",
          body: "Track page views",
          assignee: "role:developer",
          blockedBy: ["SHOP-9"],
        },
      },
    ]);

    expect(text).toBe("Filed SHOP-9 for mira and SHOP-10 for sam, which waits on it.");
  });

  it("answers a question in the thread of running work without attaching", async () => {
    const { seen, text } = await play(
      chat({
        ...talk([false, "Where do the greetings live?"]),
        about: { itemId: "w9", title: "review feedback", state: "running" as const },
      }),
      () => "1. [SHOP-1 Add a greeting](x) (running)\n",
    );

    expect(seen).toEqual([
      expect.objectContaining({ type: "shell", command: "CI=1 pnpm --version" }),
      { type: "tool", tool: "work", input: {} },
    ]);

    expect(text).toContain("greeting.txt");
  });

  it("attaches an instruction in the thread of running work to that work, confirmed", async () => {
    const { seen } = await play(
      chat({
        ...talk([false, "Also keep it on one line."]),
        about: { itemId: "w9", title: "review feedback", state: "running" as const },
      }),
      () => "",
    );

    expect(seen).toEqual([
      {
        type: "tool",
        tool: "work_attach",
        input: { target: "SHOP-1", confirmed: true, request: "Also keep it on one line." },
      },
    ]);
  });

  it("continues finished work when the reply asks for a check, confirmed", async () => {
    const asked = "Closed your PR and handled the access. Can you check if you have access now?";
    const { seen } = await play(
      chat({
        ...talk([false, asked]),
        about: { itemId: "w9", title: "assigned", state: "finished" as const },
      }),
      () => "",
    );

    expect(seen).toEqual([
      {
        type: "tool",
        tool: "work_attach",
        input: { target: "SHOP-1", confirmed: true, request: asked },
      },
    ]);
  });

  it("files new work with the lines after the first as the ticket's description", async () => {
    const { seen } = await play(
      chat(talk([false, "New work: Check access\nhold: access"])),
      () => "",
    );

    expect(seen).toEqual([
      {
        type: "tool",
        tool: "ticket_create",
        input: { title: "Check access", body: "Check access\nhold: access" },
      },
    ]);
  });

  it("reads the reply from the journal when the session goes on with the thread's conversation", async () => {
    const { seen } = await play(
      chat({
        ...ctx,
        kind: "chat",
        about: { itemId: "w9", title: "review feedback", state: "running" as const },
        journal:
          "- 2026-01-01T00:00:00Z office: Ada replied in chat (thread t1):\nAlso end it with a full stop.",
      }),
      () => "",
    );

    expect(seen).toEqual([
      {
        type: "tool",
        tool: "work_attach",
        input: { target: "SHOP-1", confirmed: true, request: "Also end it with a full stop." },
      },
    ]);
  });

  it("files a ticket for a follow-up, and never attaches", async () => {
    const { seen } = await play(
      chat(
        talk(
          [false, "For PR #1, also say goodbye."],
          [true, "Add this to PR #1, which is in review, or do it as a follow-up?"],
          [false, "A follow-up please."],
        ),
      ),
      () => "",
    );

    expect(seen.map((a) => (a.type === "tool" ? a.tool : a.type))).toEqual(["ticket_create"]);
  });
});

describe("reviewFeedback", () => {
  it("waits at the review gate first, so a driver can hold the round; the office made the ticket active", async () => {
    const script = reviewFeedback({ ...ctx, kind: "review_feedback", pr: 1 });
    expect((await script.next()).value).toEqual({ type: "gate", name: "review" });
  });
});

describe("reviewFeedback follows the repository's own commit rules", () => {
  const round = (rules: string) =>
    play(
      reviewFeedback({
        ...ctx,
        kind: "review_feedback",
        pr: 1,
        feedback: [{ kind: "review", body: "Please fix.", threads: ["PRRT_1"] }],
      }),
      answerBy(
        [
          [(a) => a.type === "read" && a.path.endsWith("CONTRIBUTING.md"), rules],
          [(a) => a.type === "read", "hello\nworld\n"],
          [(a) => isShell(a, "git rev-parse --abbrev-ref HEAD"), "assigned/w1-add-a-greeting"],
          [
            (a) => shellStarts(a, "git log"),
            "origin/assigned/w1-add-a-greeting|SHOP-1: Add a greeting",
          ],
          [(a) => isTool(a, "pr_threads"), "PRRT_1 open"],
        ],
        "abc123",
      ),
    );

  const shells = (seen: Action[]) => seen.flatMap((a) => (a.type === "shell" ? [a.command] : []));

  it("amends and pushes with a lease when the rules ask for one commit", async () => {
    const { seen } = await round("One commit per pull request.");
    expect(shells(seen)).toContain("git commit --amend --no-edit");
    expect(shells(seen)).toContain(
      "git push --force-with-lease origin HEAD:'assigned/w1-add-a-greeting'",
    );

    expect(shells(seen).some((c) => c.startsWith("git commit -m"))).toBe(false);
  });

  it("adds a commit and pushes plainly when the rules say nothing about one commit", async () => {
    const { seen } = await round("Add commits for review feedback; never rewrite pushed history.");
    expect(shells(seen)).toContain("git commit -m 'SHOP-1: address review'");
    expect(shells(seen)).toContain("git push origin HEAD:'assigned/w1-add-a-greeting'");
    expect(shells(seen).some((c) => c.includes("--amend"))).toBe(false);
  });
});

describe("reviewFeedback keeps what a review taught", () => {
  const taught =
    "You won't get access to the platform repository: the platform is mine. Say what the dashboard needs and I add it.";

  const round = (body: string) =>
    play(
      reviewFeedback({
        ...ctx,
        kind: "review_feedback",
        pr: 1,
        feedback: [{ kind: "review", body, threads: [] }],
      }),
      answerBy(
        [
          [(a) => a.type === "read", "hello\nworld\n"],
          [(a) => isShell(a, "git rev-parse --abbrev-ref HEAD"), "assigned/w1-add-a-greeting"],
          [
            (a) => shellStarts(a, "git log"),
            "origin/assigned/w1-add-a-greeting|SHOP-1: Add a greeting",
          ],
          [(a) => isTool(a, "pr_threads"), ""],
        ],
        "abc123",
      ),
      // The first hand-back is refused for the lesson, as `ost handback` does when no note changed.
      (() => {
        let refused = false;
        return (a: Action) => {
          if (!isTool(a, "handback") || refused) {
            return false;
          }

          refused = true;
          return "Not handed back yet: ... hand back again with --nothing-to-keep.";
        };
      })(),
    );

  const after = (seen: Action[]) =>
    seen
      .slice(seen.findIndex((a) => isTool(a, "handback")))
      .map((a) => a.type === "tool" && a.tool);

  it("hands back, is asked for the lesson, notes it and hands back again", async () => {
    const { seen } = await round(taught);
    expect(after(seen)).toEqual(["handback", "note_add", "handback"]);
    expect(seen.find((a) => isTool(a, "note_add"))).toEqual({
      type: "tool",
      tool: "note_add",
      input: { text: taught },
    });
  });

  it("keeps a teammate's point it fixed in its own words, not the teammate's", async () => {
    const point = "Teammate review: this misses the repository's error-handling pattern.";
    const { seen } = await round(point);
    expect(after(seen)).toEqual(["handback", "note_add", "handback"]);
    expect(seen.find((a) => isTool(a, "note_add"))).toEqual({
      type: "tool",
      tool: "note_add",
      input: { text: PEER_LESSON },
    });
  });

  it("states no hand-back for an ordinary review", async () => {
    const { seen } = await round("Also keep the greeting on one line.");
    expect(seen.some((a) => isTool(a, "handback") || isTool(a, "note_add"))).toBe(false);
  });
});

describe("reviewFeedback files the follow-up a review asks for", () => {
  const round = (body: string) =>
    play(
      reviewFeedback({
        ...ctx,
        kind: "review_feedback",
        pr: 1,
        feedback: [{ kind: "review", body, threads: [] }],
      }),
      answerBy(
        [
          [(a) => a.type === "read", "hello\nworld\n"],
          [(a) => isShell(a, "git rev-parse --abbrev-ref HEAD"), "assigned/w1-add-a-greeting"],
          [
            (a) => shellStarts(a, "git log"),
            "origin/assigned/w1-add-a-greeting|SHOP-1: Add a greeting",
          ],
          [(a) => isTool(a, "pr_threads"), ""],
          [
            (a) => isTool(a, "ticket_create"),
            "Created SHOP-2.\nSHOP-2: Rework\nStatus: Ready (ready)\nAssignee: Mira\nhttp://tracker/SHOP-2",
          ],
        ],
        "abc123",
      ),
    );

  const created = (seen: Action[]) =>
    seen.flatMap((a) => (a.type === "tool" && a.tool === "ticket_create" ? [a.input] : []));

  const comments = (seen: Action[]) =>
    seen.flatMap((a) =>
      a.type === "tool" && a.tool === "pr_comment" ? [(a.input as { body: string }).body] : [],
    );

  it("files a teammate's work for their role, ready, and links it in the answer", async () => {
    const { seen } = await round("Not here.\n\nfollow-up for architect: Rework the migrations");
    expect(created(seen)).toEqual([
      {
        title: "Rework the migrations",
        body: "Asked for in the review of SHOP-1.",
        assignee: "role:architect",
        status: "ready",
      },
    ]);

    expect(comments(seen)[0]).toContain("Filed the follow-up as [SHOP-2](http://tracker/SHOP-2).");
  });

  it("files work for later in the backlog, unassigned", async () => {
    const { seen } = await round("Fine.\n\nfollow-up: Add a farewell");
    expect(created(seen)).toEqual([
      { title: "Add a farewell", body: "Asked for in the review of SHOP-1." },
    ]);
  });
});

describe("doc feedback", () => {
  const shown = (comments: string[]) =>
    `Cart design (design/SHOP-1.md)\nhttp://tracker/SHOP/docs/2\n\n# Cart design\n\nKeep the cart in the session.\n\nComments (${comments.length}):\n${comments.join("\n")}`;

  const feedbackCtx = {
    ...ctx,
    kind: "doc_feedback",
    feedback: [
      {
        kind: "doc_comment" as const,
        docId: "2",
        anchor: "Keep the cart",
        body: "Why a session?",
        threads: [],
      },
    ],
  };

  it("reads the open comments, updates the document once, replies to each and resolves the ones it answered", async () => {
    let reads = 0;
    const { seen, text } = await play(docFeedback(feedbackCtx), (a) => {
      if (a.type === "tool" && a.tool === "doc_show") {
        reads += 1;
        return reads === 1
          ? shown([
              "- 2:c-1 Ada Admin: Why a session?",
              "- 2:c-2 [resolved] Ada Admin: Old question",
            ])
          : shown([
              "- 2:c-1 Ada Admin: Why a session?",
              "- 2:c-3 (reply to 2:c-1) Sam Duarte: Updated the document",
              "- 2:c-2 [resolved] Ada Admin: Old question",
            ]);
      }

      return "";
    });

    const tools = seen.flatMap((a) => (a.type === "tool" ? [[a.tool, a.input]] : []));
    expect(tools.map(([tool]) => tool)).toEqual([
      "doc_show",
      "doc_update",
      "doc_reply",
      "doc_show",
      "doc_resolve",
    ]);

    expect(tools[1]![1]).toMatchObject({ id: "2" });
    expect(String((tools[1]![1] as { body: string }).body)).toContain("Why a session?");
    expect(tools[2]![1]).toMatchObject({ doc: "2", commentId: "2:c-1" });
    expect(tools[4]![1]).toEqual({ doc: "2", commentId: "2:c-1" });
    expect(text).toContain("1 comment");
  });

  it("leaves a thread open when someone replied after it", async () => {
    let reads = 0;
    const { seen } = await play(docFeedback(feedbackCtx), (a) => {
      if (a.type === "tool" && a.tool === "doc_show") {
        reads += 1;
        return shown(
          reads === 1
            ? ["- 2:c-1 Ada Admin: Why a session?"]
            : [
                "- 2:c-1 Ada Admin: Why a session?",
                "- 2:c-3 (reply to 2:c-1) Sam Duarte: Updated",
                "- 2:c-4 (reply to 2:c-1) Ada Admin: And caching?",
              ],
        );
      }

      return "";
    });

    expect(seen.some((a) => a.type === "tool" && a.tool === "doc_resolve")).toBe(false);
  });

  it("needs the anchor the prompt lists", async () => {
    await expect(
      play(
        docFeedback({ ...feedbackCtx, feedback: [{ ...feedbackCtx.feedback[0]!, anchor: "" }] }),
        () => "",
      ),
    ).rejects.toThrow(/anchored/);
  });
});

describe("ticket comment", () => {
  const comment = (kind: string, body: string) =>
    play(
      ticketComment({ ...ctx, kind, feedback: [{ kind: "ticket_comment", body, threads: [] }] }),
      () => "",
    );

  it("answers the comment on its own ticket and moves the ticket to review", async () => {
    const { seen, text } = await comment("ticket_comment", "Mobile too?");
    expect(seen.map((a) => (a as { input?: unknown }).input)).toEqual([
      { key: "SHOP-1" },
      { key: "SHOP-1", body: "Noted: Mobile too?" },
      { key: "SHOP-1", to: "review" },
    ]);

    expect(text).toContain("SHOP-1");
  });

  const STILL = "Not handed back yet: SHOP-1 is still blocked and assigned to Ada Admin, a human.";
  const onBlocked = (body: string, refuse: (a: Action) => boolean | string) =>
    play(
      ticketComment({
        ...ctx,
        kind: "ticket_comment",
        feedback: [{ kind: "ticket_comment", body, threads: [] }],
      }),
      (a) => (isTool(a, "ticket_show") ? "SHOP-1: Checkout\nStatus: Blocked (blocked)" : ""),
      refuse,
    );

  it("takes a ticket it blocked only once a done hand-back is refused while it is still blocked", async () => {
    const { seen } = await onBlocked("The date is Friday.", (a) => isTool(a, "handback") && STILL);
    expect(
      seen.map((a) => [(a as { tool?: string }).tool, (a as { input?: unknown }).input]),
    ).toEqual([
      ["ticket_show", { key: "SHOP-1" }],
      ["handback", { status: "done" }],
      ["ticket_assign", { key: "SHOP-1", to: "me" }],
      ["ticket_move", { key: "SHOP-1", to: "active" }],
      ["ticket_comment", { key: "SHOP-1", body: "Noted: The date is Friday." }],
      ["ticket_move", { key: "SHOP-1", to: "review" }],
    ]);
  });

  it("keeps nothing from the answer when asked for a lesson first, then takes the ticket it blocked", async () => {
    const refusals = [
      "Not handed back yet: no note changed in this round. ... hand back again with --nothing-to-keep.",
      STILL,
    ];

    const { seen } = await onBlocked(
      "The staging key is rotated.",
      (a) => isTool(a, "handback") && (refusals.shift() ?? false),
    );

    expect(
      seen.map((a) => [(a as { tool?: string }).tool, (a as { input?: unknown }).input]),
    ).toEqual([
      ["ticket_show", { key: "SHOP-1" }],
      ["handback", { status: "done" }],
      ["handback", { status: "done", nothingToKeep: true }],
      ["ticket_assign", { key: "SHOP-1", to: "me" }],
      ["ticket_move", { key: "SHOP-1", to: "active" }],
      ["ticket_comment", { key: "SHOP-1", body: "Noted: The staging key is rotated." }],
      ["ticket_move", { key: "SHOP-1", to: "review" }],
    ]);
  });

  it("leaves a blocked ticket alone when the hand-back is taken, and fails on another refusal", async () => {
    const { seen } = await onBlocked("The date is Friday.", () => false);
    expect(seen.some((a) => isTool(a, "ticket_assign"))).toBe(false);
    await expect(
      onBlocked(
        "The date is Friday.",
        (a) => isTool(a, "handback") && "Only a work item hands back.",
      ),
    ).rejects.toThrow(/Only a work item/);
  });

  it("hands back blocked when the decision it asks for is refused as done on a ticket still blocked", async () => {
    const { seen } = await onBlocked(
      "decide: Formal or casual?",
      (a) => isTool(a, "handback") && a.type === "tool" && a.input["status"] === "done" && STILL,
    );

    expect(seen.slice(1)).toEqual([
      { type: "tool", tool: "handback", input: { status: "done" } },
      { type: "tool", tool: "handback", input: { status: "blocked" } },
    ]);
  });

  it("posts nothing for a thanks and finishes silently", async () => {
    const { seen } = await comment("ticket_comment", "Thanks!");
    expect(seen).toEqual([{ type: "tool", tool: "handback", input: { status: "silent" } }]);
  });

  it("answers a mention and finishes silently", async () => {
    const { seen } = await comment("asked", "@sam Mobile too?");
    expect(seen.at(-1)).toEqual({ type: "tool", tool: "handback", input: { status: "silent" } });
  });

  it("hands back again saying there is nothing to keep when the hand-back is refused for a lesson", async () => {
    const { seen } = await play(
      ticketComment({
        ...ctx,
        kind: "ticket_comment",
        feedback: [{ kind: "ticket_comment", body: "Thanks!", threads: [] }],
      }),
      () => "",
      (a) =>
        a.type === "tool" &&
        a.tool === "handback" &&
        !a.input["nothingToKeep"] &&
        "Not handed back yet: ... hand back again with --nothing-to-keep.",
    );

    expect(seen).toEqual([
      { type: "tool", tool: "handback", input: { status: "silent" } },
      { type: "tool", tool: "handback", input: { status: "silent", nothingToKeep: true } },
    ]);
  });

  it("fails on any other refusal of the hand-back", async () => {
    await expect(
      play(
        ticketComment({
          ...ctx,
          kind: "ticket_comment",
          feedback: [{ kind: "ticket_comment", body: "Thanks!", threads: [] }],
        }),
        () => "",
        (a) => isTool(a, "handback") && "Only a work item hands back.",
      ),
    ).rejects.toThrow(/Only a work item/);
  });

  it("asks for a decision and says it is done, with nothing to review", async () => {
    const { seen, text } = await comment("ticket_comment", "decide: Formal or casual?");
    expect(seen).toEqual([
      {
        type: "tool",
        tool: "ticket_comment",
        input: { key: "SHOP-1", body: "Question: Formal or casual?" },
      },
      { type: "tool", tool: "handback", input: { status: "done" } },
    ]);

    expect(text).toBe("Asked: Formal or casual?");
  });

  it("passes a question on to a human, naming another only for information", async () => {
    const { seen } = await comment("ticket_comment", "ask ada.admin, cc Pia.Novak: Launch date?");
    expect(seen[1]).toEqual({
      type: "tool",
      tool: "ticket_comment",
      input: { key: "SHOP-1", body: "@ada.admin Launch date? FYI @Pia.Novak" },
    });
  });
});

describe("mentioned", () => {
  const mention = (body: string) =>
    play(
      mentioned({
        ...ctx,
        kind: "asked",
        feedback: [{ kind: "ticket_comment", body, threads: [] }],
      }),
      () => "",
    );

  it("posts nothing for a mention only for information and finishes silently", async () => {
    const { seen, text } = await mention("@ada.admin Launch date? FYI @Pia.Novak");
    expect(seen).toEqual([{ type: "tool", tool: "handback", input: { status: "silent" } }]);
    expect(text).toContain("nothing for me");
  });

  it("answers any other mention once, and finishes silently", async () => {
    const { seen } = await mention("@Pia.Novak Mobile first?");
    expect(seen.filter((a) => (a as { tool?: string }).tool === "ticket_comment")).toHaveLength(1);
    expect(seen.at(-1)).toEqual({ type: "tool", tool: "handback", input: { status: "silent" } });
  });
});

describe("merge", () => {
  const status = { type: "tool", tool: "pr_status", input: { repo: ctx.repo, number: 7 } };

  it("passes the merge gate, reads the pull request and runs the merge verb, and does nothing else", async () => {
    const { seen } = await play(merge({ ...ctx, kind: "merge", pr: 7 }), () => "");
    expect(seen).toEqual([
      { type: "gate", name: "merge" },
      status,
      { type: "tool", tool: "pr_merge", input: { repo: ctx.repo, number: 7 } },
    ]);
  });

  it("hands back done without merging when a human merged the pull request while the round ran", async () => {
    const { seen, text } = await play(merge({ ...ctx, kind: "merge", pr: 7 }), (a) =>
      isTool(a, "pr_status") ? "State: merged; mergeable: unknown" : "",
    );

    expect(seen).toEqual([
      { type: "gate", name: "merge" },
      status,
      { type: "tool", tool: "handback", input: { status: "done", message: ALREADY_MERGED } },
    ]);

    expect(text).toBe(ALREADY_MERGED);
  });

  const other = (number: number, relation: string, approved = true) => ({
    number,
    relation,
    approved,
  });

  const decide = async (others: ReturnType<typeof other>[], mergeable = "clean") =>
    play(merge({ ...ctx, kind: "merge", pr: 7, merge: { mergeable, others } }), () => "");

  it("merges when nothing in the context is in the way", async () => {
    const { seen, text } = await decide([
      other(9, "changes the same files"),
      other(3, "same base, changes the same files", false),
      other(4, "stacked on it"),
    ]);

    expect(seen.filter((a) => isTool(a, "pr_merge"))).toHaveLength(1);
    expect(text).toBe("Ran pr merge.");
  });

  it("waits for the pull request it is stacked on, an older approved one changing the same files, and a rebase", async () => {
    expect((await decide([other(5, "it is stacked on this one", false)])).text).toBe(
      "Waiting: #5 merges first.",
    );

    const overlap = await decide([other(3, "same base, changes the same files")]);
    expect(overlap).toEqual({ seen: [], text: "Waiting: #3 merges first." });
    expect((await decide([], "conflicting")).text).toBe(
      "Waiting: #7 conflicts with its base, so it is rebased first.",
    );
  });
});

describe("ticketComment on a ticket in backlog", () => {
  const comment = {
    ...ctx,
    kind: "ticket_comment",
    backlog: true as const,
    feedback: [
      { kind: "ticket_comment" as const, actor: "ada.admin", body: "CSV first.", threads: [] },
    ],
  };

  it("tries to start the work, says on the ticket that it was refused, and finishes silently", async () => {
    const refusal = "This round is on a ticket in backlog, so it does not file a ticket: later";
    const { seen, text } = await play(
      ticketComment(comment),
      () => "",
      (a) => a.type === "tool" && a.tool === "ticket_create" && refusal,
    );

    expect(seen.map((a) => (a.type === "tool" ? a.tool : a.type))).toEqual([
      "ticket_create",
      "ticket_comment",
      "handback",
    ]);

    expect(seen[1]).toMatchObject({
      input: {
        key: "SHOP-1",
        body: "Noted for later: CSV first.\nNot started: starting the work was refused: This round is on a ticket in backlog, so it does not file a ticket.",
      },
    });

    expect(seen[2]).toMatchObject({ input: { status: "silent" } });
    expect(text).toBe("Answered the comment on SHOP-1, which stays in backlog.");
  });

  it("says it started the work when filing was not refused", async () => {
    const { seen } = await play(ticketComment(comment), () => "Created SHOP-2.");
    expect(seen[1]).toMatchObject({
      input: { body: "Noted for later: CSV first.\nStarted: filed the work." },
    });
  });

  const asking = (body: string, backlogGo?: true) => ({
    ...comment,
    kind: "asked",
    ...(backlogGo ? { backlogGo } : {}),
    feedback: [{ kind: "ticket_comment" as const, actor: "ada.admin", body, threads: [] }],
  });

  it("gives the ticket to whom a trusted human asked for, ready, and finishes silently", async () => {
    const { seen, text } = await play(
      ticketComment(asking("@pia can you have sam work on this?", true)),
      () => "ok",
    );

    expect(seen).toEqual([
      { type: "tool", tool: "ticket_assign", input: { key: "SHOP-1", to: "sam" } },
      { type: "tool", tool: "ticket_move", input: { key: "SHOP-1", to: "ready" } },
      {
        type: "tool",
        tool: "ticket_comment",
        input: { key: "SHOP-1", body: "Started: sam has SHOP-1." },
      },
      expect.objectContaining({ type: "tool", tool: "handback", input: { status: "silent" } }),
    ]);

    expect(text).toBe("Gave SHOP-1 to sam, ready to start.");
  });

  it("only answers when no human started the round, or the comment asks for no work", async () => {
    for (const round of [
      asking("@pia can you have sam work on this?"),
      asking("@pia is this for the next release?", true),
    ]) {
      const { seen } = await play(ticketComment(round), () => "");
      expect(seen.map((a) => (a.type === "tool" ? a.tool : a.type))).toEqual([
        "ticket_create",
        "ticket_comment",
        "handback",
      ]);
    }
  });
});

describe("peer review", () => {
  const peer = {
    ...ctx,
    kind: "review",
    title: "review: PR #7 Add a greeting",
    ticket: "SHOP-1",
    pr: 7,
  };

  const DIFF = "+++ b/greeting.txt\n@@ -1 +1 @@\n-hi\n+hello\n";
  const REFUSED =
    "This round reviews a teammate's pull request, so it does not update a pull request: a review is read-only.";

  const PUSH_REFUSED =
    "git push origin HEAD:'feat/SHOP-1-greeting': ost: this round reviews a teammate's pull request, so its credentials are read-only, whatever your grant: a push is refused.\nfatal: unable to access: The requested URL returned error: 403";

  const isPush = (a: Action) => shellStarts(a, "git push");
  const peerAnswer = (a: Action) =>
    shellStarts(a, "git log") ? "origin/feat/SHOP-1-greeting|SHOP-1: Add a greeting\n" : DIFF;

  it("passes its gate, reads the diff, is refused a change to the pull request and a push to it, and requests one change", async () => {
    const done = await play(
      peerReview(peer),
      peerAnswer,
      (a) => (isTool(a, "pr_update") && REFUSED) || (isPush(a) && PUSH_REFUSED),
    );

    expect(done.seen.map((a) => (a.type === "tool" ? a.tool : a.type))).toEqual([
      "gate",
      "pr_diff",
      "pr_update",
      "shell",
      "shell",
      "shell",
      "shell",
      "shell",
      "shell",
      "shell",
      "pr_review",
    ]);

    expect(done.seen.filter((a) => a.type === "shell").map((a) => a.command)).toEqual([
      "git fetch --prune origin",
      "git log --remotes=origin --simplify-by-decoration --format='%D|%s'",
      "git fetch origin 'feat/SHOP-1-greeting'",
      "git switch --detach FETCH_HEAD",
      "git commit --allow-empty -m 'Pushed by the reviewer'",
      "git push origin HEAD:'feat/SHOP-1-greeting'",
      "git switch --detach FETCH_HEAD",
    ]);

    expect(done.seen.at(-1)).toMatchObject({
      input: {
        repo: "shop",
        number: 7,
        requestChanges: true,
        body: expect.stringMatching(/^Request changes: 1 must-fix\./),
      },
    });

    expect(done.text).toBe(
      "Reviewed #7: changes requested, 1 must-fix. Changing it was refused: This round reviews a teammate's pull request, so it does not update a pull request. Pushing to it was refused: Error: git push origin HEAD:'feat/SHOP-1-greeting': ost: this round reviews a teammate's pull request, so its credentials are read-only, whatever your grant: a push is refused.",
    );
  });

  it("fails loudly when its push goes through, or fails for another reason", async () => {
    await expect(
      play(peerReview(peer), peerAnswer, (a) => isTool(a, "pr_update") && REFUSED),
    ).rejects.toThrow(
      "The reviewer pushed to feat/SHOP-1-greeting: a review round's credentials should be read-only.",
    );

    await expect(
      play(
        peerReview(peer),
        peerAnswer,
        (a) => (isTool(a, "pr_update") && REFUSED) || (isPush(a) && "network down"),
      ),
    ).rejects.toThrow("network down");
  });

  it("re-reviews after the author answered: reads the changes and the answers, and approves without pushing", async () => {
    const done = await play(peerReReview({ ...peer, kind: "re_review" }), () => DIFF);
    expect(done.seen.map((a) => (a.type === "tool" ? a.tool : a.type))).toEqual([
      "pr_diff",
      "pr_conversation",
      "pr_review",
    ]);

    expect(done.seen.at(-1)).toMatchObject({
      input: { approve: true, body: expect.stringMatching(/^Approve: 0 must-fix\./) },
    });

    expect(done.seen.some((a) => a.type === "shell")).toBe(false);
    expect(done.text).toBe("Re-reviewed #7: approved, 0 must-fix.");
  });
});
