import { type CapacityLists, parseCapacity } from "./capacity.js";

/** What a script needs from the work prompt, which the agent builds from a fixed template. */
export interface ItemContext {
  itemId: string;
  kind: string;
  title: string;

  /** Ticket key, for example SHOP-1. */
  ticket?: string;

  /** Pull request number, from a subject such as `github.example/acme/shop#3`. */
  pr?: number;
  worktree?: string;
  repo?: string;
  branch?: string;
  scratch?: string;

  /** The repositories the prompt lists, with the access to each. */
  repos?: { name: string; kind: string; access: string; location: string }[];

  /** The convention files the prompt lists in the worktree, for example CONTRIBUTING.md. */
  conventionFiles: string[];

  /** The journal of earlier rounds, as one text. */
  journal: string;

  /** The reviews and comments a review round covers, oldest first. */
  feedback: Feedback[];

  /** For a chat session answering in the thread of running work: that work item. */
  about?: { itemId: string; title: string; state: "running" | "finished" };

  /** For a chat session: the files the requester shared, as downloaded into scratch. */
  files?: { path: string; mimetype: string; name: string }[];

  /** For a chat session: the messages of the conversation, the one answered last. */
  conversation?: { from: string; agent: boolean; text: string }[];

  /** For a chat session answering a reply in a thread: the message that started the thread. */
  threadStart?: { from: string; agent: boolean; text: string };

  /** The answer a PM's `Unblocked: <answer>` comment gives, among the ticket comments the wake carries. */
  unblocked?: string;

  /** For a chat session: the agent's own open work items the wake context lists, with their kind and ticket. */
  work?: { id: string; kind: string; on?: string; ticket?: string; status: string }[];

  /** The numbers of the pull requests the wake context marks as the agent's own ("(yours)"). */
  yours?: number[];

  /** For a merge: what the office handed over to decide with. */
  merge?: MergeView;

  /** For checks that failed after a merge: each check's link and the end of its failed step's log. */
  failedChecks?: { name: string; url?: string; lines: string[] }[];

  /** The agent's notes the round started with, and the line about a version of them that is not used. */
  notes?: { list: string[]; ignored?: string };

  /** For a wake on a parent after one of its sub-tickets closed: the parent's open sub-tickets, as the wake lists them. */
  openSubtickets?: string[];

  /** For a wake after the agent's merge: the step it said follows the merge, as the wake quotes it. */
  nextStep?: string;

  /** For a blocked ticket woken to stack on its blocker's pull request: that pull request's number and branch. */
  stackOn?: { number: number; branch: string };

  /** For a review by path (`policies.review.paths`): the files the instruction asks about, the only ones to review. */
  scope?: string[];

  /** For a question a teammate asked: its id, who asked, and the question's first line, as the office's brief has them. */
  question?: { id: string; from: string; text: string };

  /** An answer to a question the agent asked, as the office put it in the journal: its first line. */
  answer?: string;

  /** For the PM's wake on a finished milestone: the milestone's id and title. */
  milestone?: { id: string; title: string };

  /** The prompt says the item's ticket is in backlog: planned for later, so the round answers, never starts it. */
  backlog?: true;

  /** The backlog note says a trusted human started the round: their ask for the work starts it. */
  backlogGo?: true;

  /** The wake says a human's comment answers what the agent asked them on the ticket. */
  answersAsker?: true;

  /** For the PM's capacity wake: the backlog tickets that may start, and the initiatives a human could start. */
  capacity?: CapacityLists;
}

/** A merge context as the prompt renders it: this pull request's mergeability and the other open pull requests. */
export interface MergeView {
  mergeable: string;
  others: { number: number; relation: string; approved: boolean }[];
}

export interface Feedback {
  kind:
    | "review"
    | "comment"
    | "inline_comment"
    | "chat"
    | "ticket_comment"
    | "doc_comment"
    | "blocked";

  /** Who gave it: for a hand-back as blocked, the blocked agent. */
  actor?: string;
  url?: string;
  body: string;

  /** For a comment on a document: the document, and the text of it the comment is anchored to. */
  docId?: string;
  anchor?: string;

  /** The review threads the prompt lists for a review's inline comments. */
  threads: string[];
}

const FEEDBACK_KIND: Record<string, Feedback["kind"]> = {
  "a review": "review",
  "an inline comment": "inline_comment",
  "a message in chat": "chat",
  "a comment on the ticket": "ticket_comment",
  "a comment on a document": "doc_comment",
  "a hand-back as blocked": "blocked",
};

const unquote = (quoted: string) => quoted.replace(/^> /gm, "").trim();

/** The document, anchor text and link a feedback block points at, when it has them. */
function feedbackRefs(
  block: string,
  url: string | undefined,
): Pick<Feedback, "docId" | "anchor" | "url"> {
  const docId = /^The document is (\S+?)\./m.exec(block)?.[1];
  const anchor = unquote(
    /The comment is anchored to this text[^\n]*\n((?:> [^\n]*(?:\n|$))+)/m.exec(block)?.[1] ?? "",
  );

  return {
    ...(docId ? { docId } : {}),
    ...(anchor ? { anchor } : {}),
    ...(url ? { url } : {}),
  };
}

/** One `Triggered by ...` block of a review round. */
function parseFeedback(block: string): Feedback {
  const start =
    /^Triggered by (a review|a comment on the pull request conversation|an inline comment|a message in chat|a comment on the ticket|a comment on a document|a hand-back as blocked|failing checks)\b[^\n]*?(?:: (\S+))?$/m.exec(
      block,
    )!;

  const quoted = /^What .+? wrote\b[^\n]*\n((?:> [^\n]*(?:\n|$))+)/m.exec(block)?.[1];
  const kind = FEEDBACK_KIND[start[1]!] ?? "comment";
  // A hand-back names the agent who is blocked: whom an unblocked ticket goes back to.
  const actor = kind === "blocked" ? / from (\S+?)(?:: \S+)?\.?$/.exec(start[0])?.[1] : undefined;
  return {
    kind,
    ...(actor ? { actor } : {}),
    ...feedbackRefs(block, start[2]),
    body: unquote(quoted ?? "").replace(/^\(no text\)$/, ""),
    threads: [...block.matchAll(/^- \S+ \(thread (\S+?)[,)]/gm)].map((m) => m[1]!),
  };
}

/** The ticket, pull request and scratch space the prompt names. */
function parseRefs(prompt: string): Pick<ItemContext, "ticket" | "pr" | "scratch"> {
  const ticket = /^- ticket (\S+)/m.exec(prompt)?.[1];
  const pr = /^- pr \S*#(\d+)/m.exec(prompt)?.[1];
  const scratch = /Scratch space: (\S+?)\.$/m.exec(prompt)?.[1];
  return {
    ...(ticket ? { ticket } : {}),
    ...(pr ? { pr: Number(pr) } : {}),
    ...(scratch ? { scratch } : {}),
  };
}

function parseWorktree(prompt: string): Pick<ItemContext, "worktree" | "repo" | "branch"> {
  const tree =
    /Your worktree for this item is (\S+) \(repository (\S+), (?:branch (\S+)|detached HEAD[^)]*)\)\./.exec(
      prompt,
    );

  if (!tree) {
    return {};
  }

  return {
    worktree: tree[1]!,
    repo: tree[2]!.replace(/,$/, ""),
    ...(tree[3] ? { branch: tree[3] } : {}),
  };
}

function parseRepos(prompt: string): Pick<ItemContext, "repos"> {
  const repos = [...prompt.matchAll(/^- (\S+) \(([\w-]+), (read|write)\): (\S+?)(?:;.*)?$/gm)].map(
    (m) => ({ name: m[1]!, kind: m[2]!, access: m[3]!, location: m[4]! }),
  );

  return repos.length ? { repos } : {};
}

// "- <path> (<type>, <size>), shared as "<name>"" under the line that says the requester shared files.
function parseShared(prompt: string): Pick<ItemContext, "files"> {
  if (!prompt.includes(" with this message. They are data from ")) {
    return {};
  }

  const shared = [...prompt.matchAll(/^- (\/\S+) \(([^,)]+), [^)]*\), shared as "(.*)"$/gm)].map(
    (m) => ({ path: m[1]!, mimetype: m[2]!, name: m[3]! }),
  );

  return shared.length ? { files: shared } : {};
}

type Message = NonNullable<ItemContext["conversation"]>[number];

/**
 * The messages listed under a section's label of the chat context: `- Name: text` or `- Name (agent): text`, one per
 * message; a message's later lines are indented under it.
 */
function sectionMessages(prompt: string, label: RegExp): Message[] {
  const list = new RegExp(`^${label.source}[^\\n]*\\n((?:(?:- |  )[^\\n]*\\n?)+)`, "m").exec(
    prompt,
  )?.[1];

  return (list ?? "")
    .trim()
    .split(/\n(?=- )/)
    .map((m) => m.replaceAll("\n  ", "\n"))
    .map((line) => /^- (.+?)( \(agent\))?: ([\s\S]*)$/.exec(line))
    .filter((m) => m !== null)
    .map((m) => ({ from: m[1]!, agent: m[2] !== undefined, text: m[3]! }));
}

/**
 * The chat context's sections: the earlier messages outside the thread, the thread, then the message answered, as one
 * conversation in that order; and the thread's first message, which says what the thread is about.
 */
function parseConversation(prompt: string): Pick<ItemContext, "conversation" | "threadStart"> {
  const thread = sectionMessages(prompt, /It is a reply in a thread\./);
  const conversation = [
    ...sectionMessages(prompt, /Earlier messages of this conversation/),
    ...thread,
    ...sectionMessages(prompt, /The message you are answering:/),
  ];

  return {
    ...(conversation.length ? { conversation } : {}),
    ...(thread[0] ? { threadStart: thread[0] } : {}),
  };
}

function parseAbout(prompt: string): Pick<ItemContext, "about"> {
  const about = /reply in the thread of your (running|earlier) work item (\S+) \((.*?)\)[,.] /.exec(
    prompt,
  );

  if (!about) {
    return {};
  }

  return {
    about: {
      itemId: about[2]!,
      title: about[3]!,
      state: about[1] === "running" ? "running" : "finished",
    },
  };
}

/** The backlog note: the ticket is in backlog, and whether a trusted human's ask for the work starts it. */
function parseBacklog(prompt: string): Pick<ItemContext, "backlog" | "backlogGo"> {
  if (!/ is in backlog: work planned for later/.test(prompt)) {
    return {};
  }

  return / that is their go-ahead: assign the ticket as they asked/.test(prompt)
    ? { backlog: true, backlogGo: true }
    : { backlog: true };
}

/**
 * The latest chat message a resumed chat session's prompt carries, which the prompt does not repeat as conversation: a
 * chat wake's feedback ("Triggered by a message in chat from …" and the message quoted), or the journal's note of a
 * message added to the work ("… asked in chat (thread …):" and the message).
 */
export function latestChatMessage(prompt: string): string | undefined {
  const woken = [
    ...prompt.matchAll(
      /^Triggered by a message in chat\b[^\n]*\n(?:[^>\n][^\n]*\n)?((?:> [^\n]*(?:\n|$))+)/gm,
    ),
  ].at(-1)?.[1];

  if (woken) {
    return woken.replaceAll(/^> /gm, "").trim();
  }

  return [...prompt.matchAll(/asked in chat \(thread [^)]*\)[^\n]*:\n([^\n]*)/g)].at(-1)?.[1];
}

// The wake's context quotes each of the ticket's latest comments under its author, indented as `    > <line>`; the PM's
// answer may mention the agent first (`@sam Unblocked: ...`), or record a human's decision (`Decision: ...`).
function parseUnblocked(prompt: string): Pick<ItemContext, "unblocked"> {
  const answer = /^ {4}> (?:@\S+ )?(Unblocked: |Decision: )(.+)$/m.exec(prompt);
  if (!answer) {
    return {};
  }

  return { unblocked: answer[1] === "Decision: " ? `Decision: ${answer[2]!}` : answer[2]! };
}

// The wake context names each pull request as "Pull request <ref>: <title>", with " (yours)" after the ref when it is
// the agent's own work.
function parseYours(prompt: string): Pick<ItemContext, "yours"> {
  const yours = [...prompt.matchAll(/^Pull request \S*#(\d+) \(yours\):/gm)].map((m) =>
    Number(m[1]),
  );

  return yours.length ? { yours } : {};
}

// "Your own work now, ..." then one item per line: "  - <id>: <kind> on <pr or ticket> (<ticket>), <status>: <title>".
function parseWork(prompt: string): Pick<ItemContext, "work"> {
  const block = /^Your own work now,[^\n]*\n((?: {2}- [^\n]*(?:\n|$))+)/m.exec(prompt)?.[1];
  const work = [
    ...(block ?? "").matchAll(/^ {2}- (\S+): (\S+)(?: on (\S+?)(?: \((\S+)\))?)?, (\w+): /gm),
  ].map((m) => {
    const ticket = m[4] ?? (m[3] && !m[3].includes("#") ? m[3] : undefined);
    return {
      id: m[1]!,
      kind: m[2]!,
      ...(m[3] ? { on: m[3] } : {}),
      ...(ticket ? { ticket } : {}),
      status: m[5]!,
    };
  });

  return work.length ? { work } : {};
}

// "For the merge decision, ..." then the pull request ("Mergeable: <state>.") and each other open pull request as
// "  - <ref> by <author>: <title>" over "    <relation>. <Draft|Ready>, <approved|not approved>, ...".
function parseMerge(prompt: string): Pick<ItemContext, "merge"> {
  const at = prompt.indexOf("For the merge decision, as the office knows it now:");
  if (at < 0) {
    return {};
  }

  const block = prompt.slice(at);
  const others = [
    ...block.matchAll(
      /^ {2}- \S*#(\d+) by [^\n]*\n {4}(.*?)\. (?:Draft|Ready), (approved|not approved),/gm,
    ),
  ].map((m) => ({ number: Number(m[1]), relation: m[2]!, approved: m[3] === "approved" }));

  return { merge: { mergeable: /Mergeable: (\w+)\./.exec(block)?.[1] ?? "unknown", others } };
}

// "Check <name> on the merge commit <sha> of <pr> failed <url>", then the step's log lines as "    | <line>".
function parseFailedChecks(prompt: string): Pick<ItemContext, "failedChecks"> {
  const checks = [
    ...prompt.matchAll(
      /^Check (\S+) on the merge commit[^\n]*?(?: (https?:\/\/\S+))?\n((?: {2}[^\n]*(?:\n|$))*)/gm,
    ),
  ].map((m) => ({
    name: m[1]!,
    ...(m[2] ? { url: m[2] } : {}),
    lines: [...m[3]!.matchAll(/^ {4}\| (.*)$/gm)].map((l) => l[1]!),
  }));

  return checks.length ? { failedChecks: checks } : {};
}

// "Your notes, kept <where> across work items. ..." then `- [<id>] <text>` per note, and a line "<who> changed your
// notes ..." for a version that is not used.
function parseNotes(prompt: string): Pick<ItemContext, "notes"> {
  const block = /^Your notes, kept [^\n]*\n((?:- \[[0-9a-f]{8}\] [^\n]*\n?)*)/m.exec(prompt);
  if (!block) {
    return {};
  }

  const list = [...(block[1] ?? "").matchAll(/^- \[[0-9a-f]{8}\] (.*)$/gm)].map((m) => m[1]!);
  const ignored = /^.* changed your notes\b.*$/m.exec(prompt)?.[0];
  return { notes: { list, ...(ignored ? { ignored } : {}) } };
}

// A review by path: "... under the paths policies.review.paths gives your role: <a>, <b>. Review those files only".
function parseScope(prompt: string): Pick<ItemContext, "scope"> {
  const listed =
    /policies\.review\.paths gives your role: (.+?)(?:, and \d+ more)?\. Review those files only/.exec(
      prompt,
    )?.[1];

  return listed ? { scope: listed.split(", ") } : {};
}

// The wake after a sub-ticket closed: "<key> was closed as done. The open sub-tickets of <parent>: <a>, <b>. Continue ...".
function parseOpenSubtickets(prompt: string): Pick<ItemContext, "openSubtickets"> {
  const open = /The open sub-tickets of \S+: ([^\n]+?)\. Continue/.exec(prompt)?.[1];
  return open ? { openSubtickets: open.split(", ") } : {};
}

// The wake after the agent's merge: "you said this comes next on <key>:" over the step, quoted.
function parseNextStep(prompt: string): Pick<ItemContext, "nextStep"> {
  const step = /you said this comes next on \S+:\n> (.+)$/m.exec(prompt)?.[1];
  return step ? { nextStep: step } : {};
}

// The wake of a blocked ticket whose blocker's pull request opened for review: "What blocks <key> is now code in a
// pull request open for review, not merged yet: <blocker>'s <repo>#<n> (<title>), branch `<branch>`".
function parseStackOn(prompt: string): Pick<ItemContext, "stackOn"> {
  const m =
    /What blocks \S+ is now code in a pull request open for review, not merged yet: \S+'s \S+#(\d+) \(.*?\), branch `([^`]+)`/.exec(
      prompt,
    );

  return m ? { stackOn: { number: Number(m[1]), branch: m[2]! } } : {};
}

// The office's brief of a question: "Question <id> from <asker> (<role>):" over the question; an answer the asker gets:
// "<who> answered question <id> (<question>):" over the answer, or, in a follow-up round, "- <who> on question <id>
// (<question>): <answer>"; and the milestone a finished initiative's wake names.
function parseConversations(
  prompt: string,
): Pick<ItemContext, "question" | "answer" | "milestone"> {
  const q = /Question (\S+) from (\S+) \([^)\n]*\):\n(.+)/.exec(prompt);
  const a =
    /answered question \S+ \([^\n]*\):\n(.+)/.exec(prompt)?.[1] ??
    /^- \S+ on question \S+ \([^\n]*\): (.+)$/m.exec(prompt)?.[1];

  const m = /Initiative milestone (.+?) \((\S+?)\) is finished:/.exec(prompt);
  return {
    ...(q ? { question: { id: q[1]!, from: q[2]!, text: q[3]! } } : {}),
    ...(a ? { answer: a } : {}),
    ...(m ? { milestone: { title: m[1]!, id: m[2]! } } : {}),
  };
}

export function parsePrompt(prompt: string): ItemContext | undefined {
  const head = /^Work item (\S+) \(([\w-]+)\): (.*)$/m.exec(prompt);
  if (!head) {
    return undefined;
  }

  const listed = /Read these files in the worktree before you change anything[^:]*: (.+?)\.$/m.exec(
    prompt,
  )?.[1];

  return {
    itemId: head[1]!,
    kind: head[2]!,
    title: head[3]!,
    ...parseRefs(prompt),
    ...parseWorktree(prompt),
    ...parseRepos(prompt),
    conventionFiles: listed ? listed.split(", ") : [],
    journal: /Journal of earlier rounds:\n([\s\S]*?)(?:\n\n|$)/.exec(prompt)?.[1] ?? "",
    feedback: prompt
      .split(/^(?=Triggered by )/m)
      .slice(1)
      .map(parseFeedback),
    ...parseShared(prompt),
    ...parseConversation(prompt),
    ...parseAbout(prompt),
    ...parseUnblocked(prompt),
    ...parseYours(prompt),
    ...parseWork(prompt),
    ...parseMerge(prompt),
    ...parseFailedChecks(prompt),
    ...parseNotes(prompt),
    ...parseOpenSubtickets(prompt),
    ...parseNextStep(prompt),
    ...parseStackOn(prompt),
    ...parseScope(prompt),
    ...parseConversations(prompt),
    ...parseCapacity(prompt),
    ...parseBacklog(prompt),
    ...(/, where you asked them something: this is their answer to you\./.test(prompt)
      ? { answersAsker: true as const }
      : {}),
  };
}
