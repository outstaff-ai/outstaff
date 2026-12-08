import type {
  AdapterRegistry,
  Layout,
  Logger,
  Policy,
  RenderedWorkdir,
  Runtime,
  SecretSource,
  TeamConfig,
} from "@outstaff/core";
import type { AgentStart } from "@outstaff/protocol";
import type { ClientClock, OfficeConnection } from "#/office-client/index.js";
import type { ClonedRepo, SyncRepositoriesOptions, Workspaces } from "#/repos/index.js";
import type { Sweeper } from "#/sweep/index.js";
import type { MiseRunner, ProgramRunner, ToolStatus } from "#/tools/index.js";
import type { HomeSpace } from "#/home/index.js";
import type { AgentEnv } from "#/verbs/types.js";
import type { ChatRelay } from "./chat.types.js";
import type { ProfilePublisher } from "./types.js";
import type { WorkLoop } from "./loop.types.js";
import type { UsageReporter } from "./types.js";

export interface StartupOptions {
  /**
   * The container environment: OUTSTAFF_PERSON, OUTSTAFF_OFFICE_URL and the agent's secrets. The team comes from the
   * office; startup sets OUTSTAFF_TEAM_FILE here to a copy of it for the agent's child processes, so pass `process.env`.
   */
  env: NodeJS.ProcessEnv;

  /** The agent's home directory; the working files render into `<home>/work`. */
  home: string;
  registry: AdapterRegistry;

  /** Root of the installed stock catalog package. */
  stockCatalogDir: string;

  /** The folder the team's ejected catalog (`catalog.path`) is relative to. Default `/opt/outstaff/team/.outstaff`. */
  teamDir?: string;
  agentVersion: string;

  /** How this process started, sent in every `hello` (the runner sets it). */
  start?: AgentStart | undefined;

  /** Defaults to `envSecretSource(env)`. */
  secrets?: SecretSource;
  log?: Logger;

  /** Milliseconds between usage probes while idle. Default 600000 (10 minutes). */
  usageProbeEveryMs?: number;

  /** Milliseconds between sweeps of the workspaces of finished items. Default one day. */
  sweepEveryMs?: number;

  /** Times the sweeps (tests only). Default the system clock. */
  clock?: ClientClock;

  /** Replaces the WebSocket connection (tests only). */
  connection?: OfficeConnection;

  /** Overrides for cloning: the remote of each repo, the credential helper command, the git runner (tests only). */
  repositories?: Pick<SyncRepositoriesOptions, "remoteUrl" | "helper" | "git">;

  /**
   * Overrides for tools: the mise runner, what to do with the shims directory, and the runner of the cache tools the
   * sweep prunes with (mise, pnpm, npm) (tests only).
   */
  tools?: { mise?: MiseRunner; addToPath?: (shimsDir: string) => void; run?: ProgramRunner };
}

export interface PreparedAgent {
  person: string;
  team: TeamConfig;
  connection: OfficeConnection;
  loop: WorkLoop;

  /** Forwards usage to the office. Not started by `prepareAgent`: call `start()` once connected. */
  usage: UsageReporter;
  env: AgentEnv;
  runtime: Runtime;
  rendered: RenderedWorkdir;
  policy: Policy;
  systemPrompt: string;
  workdir: string;

  /** The repos cloned for the person, one per grant. */
  repos: ClonedRepo[];

  /** Removes the workspaces of items the person has no work on any more. Not started by `prepareAgent`: call `start()` once connected. */
  sweeper: Sweeper;

  /** What fills the agent's home, measured on demand for the doctor's fix line. */
  homeSpace: HomeSpace;

  /** The declared tools and whether each is available. */
  tools: ToolStatus[];

  /** Listens on the agent's own chat identity; absent when the team has no chat or it cannot start. */
  chat?: ChatRelay;
}

/** What the startup steps share once the team and the person are known. */
export interface StartupContext {
  opts: StartupOptions;
  person: string;
  secrets: SecretSource;
  team: TeamConfig;

  /** The folder the ejected catalog is relative to (see `StartupOptions.teamDir`). */
  teamDir: string;
  me: TeamConfig["people"][number];
  log: Logger;

  /** The settings of the agent's own process that startup set and the container did not (see `setOwnEnv`). */
  ownEnvKeys: readonly string[];
}

/** The runtime adapter the team names. */
export type RuntimeAdapter = NonNullable<ReturnType<AdapterRegistry["get"]>>;

/** What the person's chat relay and profile publisher are made from. */
export interface ChatStartOptions {
  env: AgentEnv;
  team: TeamConfig;
  me: TeamConfig["people"][number];
  role: { title: string; summary?: string | undefined } | undefined;
  model: string;
  person: string;
  log: Logger;
}

/** The chat side of the agent, when the person has a chat. */
export interface StartedChat {
  chat?: ChatRelay;
  profile?: ProfilePublisher;
}

/** What the work loop is made from, once everything else is prepared. */
export interface LoopParts extends StartedChat {
  connection: OfficeConnection;
  env: AgentEnv;
  layout: Layout;
  runtime: Runtime;
  usage: UsageReporter;
  policy: Policy;
  chatPolicy: Policy;
  systemPrompt: string;
  repos: ClonedRepo[];
  workspaces: Workspaces;

  /** Directories besides the working directory the runtime may use. */
  addDirs: string[];
  level: string;
  model: string;
}
