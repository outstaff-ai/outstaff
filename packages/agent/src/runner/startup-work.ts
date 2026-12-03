import { mkdirSync } from "node:fs";
import {
  CAPABILITIES,
  CAPABILITY_PORT,
  PROFILE_SPECS,
  artifactsDir,
  capabilityOn,
  type Capability,
  type EffectiveTool,
  type Layout,
  type RenderedWorkdir,
  type Runtime,
} from "@outstaff/core";
import { systemClientClock, type OfficeConnection } from "#/office-client/index.js";
import {
  createWorkspaces,
  markRounds,
  syncRepositories,
  type Repositories,
  type Workspaces,
} from "#/repos/index.js";
import { createNotesReader } from "#/notes/index.js";
import { createHomeSpace, type HomeSpace } from "#/home/index.js";
import {
  DEFAULT_IDLE_DAYS,
  createCachePruner,
  createSweeper,
  type Sweeper,
} from "#/sweep/index.js";
import type { ToolStatus } from "#/tools/index.js";
import type { AgentEnv } from "#/verbs/types.js";
import { createWorkLoop } from "./loop.js";
import type { WorkLoop } from "./loop.types.js";
import { installDeclaredTools } from "./startup-steps.js";
import type { LoopParts, RuntimeAdapter, StartupContext } from "./startup.types.js";
import type { UsageReporter } from "./types.js";
import { createUsageReporter } from "./usage.js";

type Roles = Record<string, { needs: string[]; optional_needs: string[] } | undefined>;

const isCapability = (name: string): name is Capability =>
  (CAPABILITIES as readonly string[]).includes(name);

/** Installs the declared tools and notes their status in the verbs' environment. Installing a tool allows nothing. */
export async function installTools(
  { opts, person, log }: StartupContext,
  env: AgentEnv,
  tools: EffectiveTool[],
): Promise<ToolStatus[]> {
  if (tools.length === 0) {
    return [];
  }

  const statuses = await installDeclaredTools(opts, tools, person, log);
  env.tools = statuses;

  return statuses;
}

/**
 * The runtime capabilities the person's roles declare (their own or an extended role's, needed or optional), that
 * their runtime provides and the team has not switched off.
 */
export function roleCapabilities(
  { team, me }: StartupContext,
  roles: Roles,
  extended: string[] | undefined,
  runtime: RuntimeAdapter,
): Capability[] {
  const declared = [me.role, ...(extended ?? [])].flatMap((name) => {
    const r = roles[name];
    return r ? [...r.needs, ...r.optional_needs] : [];
  });

  return [...new Set(declared)]
    .filter(isCapability)
    .filter(
      (cap) =>
        CAPABILITY_PORT[cap] === "runtime" &&
        runtime.capabilities.includes(cap) &&
        capabilityOn(team.policies, cap),
    );
}

/** The directories the runtime may use besides the working directory, created with it. */
export function prepareDirs(layout: Layout, capabilities: Capability[]): string[] {
  const addDirs = [
    layout.reposDir,
    layout.worktreesDir,
    layout.scratchDir,
    ...(capabilities.includes("design.canvas") ? [artifactsDir(layout)] : []),
  ];

  for (const dir of [layout.workDir, ...addDirs]) {
    mkdirSync(dir, { recursive: true });
  }

  return addDirs;
}

/** No repositories, for a person without a code host: nothing to try again either. */
const noRepositories = (): Repositories => ({
  ready: [],
  unprepared: () => [],
  retry: (name) => Promise.reject(new Error(`${name} is not a repository you have a grant on.`)),
});

/**
 * Clones the repositories the person has a grant on, and notes them in the verbs' environment; without a code host
 * there are none.
 */
export async function cloneRepositories(
  { opts, team, person, log }: StartupContext,
  env: AgentEnv,
  rendered: RenderedWorkdir,
  layout: Layout,
): Promise<Repositories> {
  if (!env.vcs) {
    log.info("no code host for this person, so no repositories are cloned", {
      reason: env.unavailable?.vcs ?? "no vcs integration is configured",
    });

    return noRepositories();
  }

  const repositories = await syncRepositories({
    team,
    person,
    vcs: env.vcs,
    profile: rendered.profile,
    reposDir: layout.reposDir,
    log,
    ...opts.repositories,
  });

  env.repositories = repositories;
  return repositories;
}

export function usageReporter(
  { opts, team, log }: StartupContext,
  connection: OfficeConnection,
  runtime: Runtime,
): UsageReporter {
  const thresholds = team.policies?.usage;

  return createUsageReporter({
    send: (windows) => connection.usage(windows),
    runtime,
    ...(thresholds
      ? {
          thresholds: {
            defer_scheduled_at: thresholds.defer_scheduled_at,
            pause_automatic_at: thresholds.pause_automatic_at,
          },
        }
      : {}),
    ...(opts.usageProbeEveryMs === undefined ? {} : { probeEveryMs: opts.usageProbeEveryMs }),
    log,
  });
}

/** The chat parts of the loop: the relay, and the chat session it runs messages in. */
const chatParts = ({ chat, profile, chatPolicy }: LoopParts) => ({
  ...(profile ? { profile } : {}),
  ...(chat
    ? { chat, chatSession: { policy: chatPolicy, builtinTools: [...PROFILE_SPECS.chat.tools] } }
    : {}),
});

/** The per-item worktrees and scratch folders under the agent's home. */
export function agentWorkspaces(
  { opts, log }: StartupContext,
  layout: Layout,
  repos: Repositories,
): Workspaces {
  return createWorkspaces({
    layout,
    repos: repos.ready,
    unprepared: repos,
    log,
    ...(opts.repositories?.git ? { git: opts.repositories.git } : {}),
  });
}

/** The environment the cache tools run in: the agent's own, with the home they keep their caches under. */
const toolEnv = (opts: StartupContext["opts"]) => ({ ...opts.env, HOME: opts.home });

/**
 * Sweeps the workspaces of items that are finished, canceled or no longer the person's, and of idle ones whose work
 * is all pushed, then prunes the caches. Not started yet.
 */
export function workSweeper(
  { opts, team, log }: StartupContext,
  connection: OfficeConnection,
  workspaces: Workspaces,
): Sweeper {
  return createSweeper({
    office: connection,
    workspaces,
    clock: opts.clock ?? systemClientClock,
    log,
    idleDays: team.agent?.sweep.idle_days ?? DEFAULT_IDLE_DAYS,
    caches: createCachePruner({
      home: opts.home,
      env: toolEnv(opts),
      log,
      ...(opts.tools?.run ? { run: opts.tools.run } : {}),
    }),
    ...(opts.sweepEveryMs === undefined ? {} : { everyMs: opts.sweepEveryMs }),
  });
}

/** What fills the agent's home, for the doctor's fix line. */
export function agentHomeSpace(
  { opts }: StartupContext,
  layout: Layout,
  connection: OfficeConnection,
  workspaces: Workspaces,
): HomeSpace {
  return createHomeSpace({
    home: opts.home,
    env: toolEnv(opts),
    worktreesDir: layout.worktreesDir,
    held: () => workspaces.held(),
    workStatus: (ids) => connection.workStatus(ids),
  });
}

export function workLoop({ opts, team, log }: StartupContext, parts: LoopParts): WorkLoop {
  const { layout, policy, repos, level, model } = parts;
  const teamFile = opts.env["OUTSTAFF_TEAM_FILE"];

  return createWorkLoop({
    ...chatParts(parts),
    office: parts.connection,
    usage: parts.usage,
    runtime: parts.runtime,
    runtimeName: team.integrations.runtime.adapter,
    env: { ...parts.env, policy, layout, workspaces: parts.workspaces },
    systemPrompt: parts.systemPrompt,
    policy,
    builtinTools: [...policy.tools.allow],
    workdir: layout.workDir,
    repos,
    workspaces: parts.workspaces,
    addDirs: parts.addDirs,
    notes: createNotesReader({ ...parts.env, layout }),
    level,
    model,
    ...(team.policies ? { policies: team.policies } : {}),
    ...(teamFile ? { rounds: markRounds(teamFile) } : {}),
    log,
  });
}
