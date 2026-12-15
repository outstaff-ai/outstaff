import type { Logger, Policy, Runtime, TeamConfig, ToolKind } from "@outstaff/core";
import type { LessonCheck } from "@outstaff/protocol";
import type { NotesReader } from "#/notes/types.js";
import type { OfficeConnection } from "#/office-client/index.js";
import type { ClonedRepo, RoundMarker, Workspaces } from "#/repos/index.js";
import type { AgentEnv, DeclaredHandBack } from "#/verbs/types.js";
import type { ChatRelay } from "./chat.types.js";
import type { ProfilePublisher, SessionManager, UsageReporter } from "./types.js";

/** What the loop uses of the office connection. Heartbeats are sent by the connection itself while an item is accepted. */
export type WorkConnection = Pick<
  OfficeConnection,
  "offers" | "accept" | "decline" | "progress" | "handBack" | "fail" | "session" | "journal"
>;

export interface WorkLoopOptions {
  office: WorkConnection;
  runtime: Runtime;

  /** The name of the runtime adapter, reported to the office with each accepted item. */
  runtimeName: string;

  /** The ports and identity the verbs use. Its `office` is wrapped to see whether the agent asked something. */
  env: AgentEnv;
  systemPrompt: string;
  policy: Policy;
  builtinTools: ToolKind[];
  workdir: string;
  addDirs: string[];

  /**
   * How chat sessions run: beside the active item, with their own policy (see the `chat` permission profile) and
   * no worktree. Without it a chat item runs like any other item.
   */
  chatSession?: { policy: Policy; builtinTools: ToolKind[] };

  /** Reads the agent's notes at the start of each round, for its prompt. Without it the prompt has none. */
  notes?: NotesReader;

  /** Per-item worktree and scratch directory. Without it items run in `workdir` alone. */
  workspaces?: Workspaces;

  /** The repositories the person has a grant on, listed in the work prompt with their access. */
  repos?: ClonedRepo[];

  /** The person's level, as the team file said when the agent started; the office records it on each run. */
  level: string;

  /** The model the person's level maps to in their runtime adapter; every run uses it. */
  model: string;
  maxTurns?: number;
  sessions?: SessionManager;

  /** Gets the usage events of the runtime and learns when the agent is busy. */
  usage?: Pick<UsageReporter, "observe" | "flush" | "setBusy">;

  /** Chat requests: the context a new chat session starts with, and the report to the requester. */
  chat?: Pick<ChatRelay, "context" | "report" | "acknowledge" | "attachments">;
  log?: Logger;

  /** Told when the work or the agent's status changes, so the chat profile follows. */
  profile?: Pick<ProfilePublisher, "changed">;

  /**
   * Marks the kind of the work item running on the work lane, for the credential commands the agent's shell starts:
   * a peer review round gets read-only credentials. Chat sessions beside it do not change it.
   */
  rounds?: RoundMarker;

  /** The team's `policies`; `acknowledge.vcs` decides whether feedback gets a reaction. */
  policies?: TeamConfig["policies"];

  /** Least time between two progress messages for an item. Default 30000. */
  progressEveryMs?: number;
  now?: () => number;
}

export interface WorkLoop {
  /**
   * Takes work items one at a time, and chat sessions beside them, until the connection ends or `stop` is called.
   * The office decides how many chat sessions it offers.
   */
  run(): Promise<void>;

  /** Takes no new items, lets the running ones finish, and ends `run`. */
  drain(): Promise<void>;

  /** Interrupts the running item, hands it back as interrupted, and ends `run`. */
  stop(): Promise<void>;
}

/** What one item's run needs from the loop. */
export interface WorkerContext {
  opts: WorkLoopOptions;
  log: Logger;
  sessions: SessionManager;
}

/** The verbs' environment for one item, and what the agent did through it. */
export interface ItemEnv {
  env: AgentEnv;

  /** The last status the agent moved each ticket to in this run. */
  moved: Map<string, string>;

  /** Whether the agent asked a question that is still open. */
  asked(): boolean;

  /** Whether a chat session filed its request as work. */
  filedWork(): boolean;

  /** Posts the one acknowledgement of everything the chat session filed, when it filed anything; never throws. */
  acknowledge(): Promise<void>;

  /** What the agent made through its verbs in this run: pull requests opened, updated or merged, documents linked. */
  produced(): string[];

  /** The hand-back the agent stated with `ost handback`, the last one; undefined when it stated none. */
  declared(): DeclaredHandBack | undefined;

  /** The message for the human the agent gave with that hand-back; undefined when it gave none. */
  message(): string | undefined;

  /** The step the agent said it takes on the ticket once its pull request merges; undefined when it said none. */
  afterMerge(): string | undefined;

  /** The round's lesson check, for the hand-back; undefined when the round had nothing to learn from (no trusted human's or teammate's feedback, no review). */
  lesson(): LessonCheck | undefined;
}
