import { effectiveTools } from "@outstaff/core";
import type { StartupOptions, PreparedAgent } from "./startup.types.js";
import { migrateMemory } from "#/notes/index.js";
import { createAgentEnv } from "#/verbs/env.js";
import { createActMaker } from "./acts.js";
import { buildIdentityPrompt } from "./identity.js";
import { agentLayout } from "./layout.js";
import { loadCatalogs, loadToolsets } from "./catalogs.js";
import { startChat } from "./startup-chat.js";
import { loadStartupContext, officeConnection } from "./startup-context.js";
import { createRuntime, runtimeAdapter, writeWorkdirFiles } from "./startup-runtime.js";
import { installToolExtensions } from "./startup-extensions.js";
import { buildPolicies, installHostCli, renderWorkdir } from "./startup-steps.js";
import {
  agentWorkspaces,
  cloneRepositories,
  installTools,
  prepareDirs,
  roleCapabilities,
  usageReporter,
  workLoop,
  workSweeper,
  agentHomeSpace,
} from "./startup-work.js";

const DEFAULT_SECRETS_DIR = "/run/secrets/outstaff";

/**
 * Everything the agent needs before it takes work: the office connection, the team the office sends over it, the
 * person's rendered working files, the permission policy and the runtime. It connects to the office to learn the
 * team; work is taken only once the caller runs the loop.
 */
export async function prepareAgent(opts: StartupOptions): Promise<PreparedAgent> {
  const connection = officeConnection(opts);
  const ctx = await loadStartupContext(opts, connection);
  const { team, me, person, secrets, log } = ctx;
  // The runtime and the model of the person's level first: a start that cannot run stops before any work.
  const { def: runtimeDef, model } = runtimeAdapter(ctx);
  const env = await createAgentEnv({
    team,
    person,
    registry: opts.registry,
    secrets,
    office: connection,
    log,
  });

  // Acts the office decided for this person are made here, as the person, without a model run.
  const acts = createActMaker({ env, office: connection, log });
  connection.onActs((list) => void acts.make(list));

  const layout = agentLayout(opts.home, opts.env["OUTSTAFF_SECRETS_DIR"] ?? DEFAULT_SECRETS_DIR);

  // Working files: stock catalog plus the team's ejected one, laid out the way the runtime expects them.
  const catalogs = loadCatalogs(opts.stockCatalogDir, team, ctx.teamDir);
  const rendered = renderWorkdir(team, person, layout.workDir, catalogs, log);
  const roles = { ...catalogs.stock.roles, ...catalogs.ejected?.roles };
  const role = roles[me.role];
  const toolsets = loadToolsets([opts.stockCatalogDir, catalogs.ejected?.dir], rendered.profile);

  // Person beats team beats toolset. Installing a tool allows nothing; its `allow` becomes policy rules below.
  const tools = effectiveTools({ toolsets, team: team.tools, person: me.tools });
  const toolStatuses = await installTools(ctx, env, tools);
  installHostCli(opts, env);
  const extensions = await installToolExtensions(
    opts,
    env,
    { team, person, profile: rendered.profile, log },
    tools,
    toolStatuses,
  );

  const capabilities = roleCapabilities(ctx, roles, rendered.extends, runtimeDef);
  const addDirs = prepareDirs(layout, capabilities);
  // Notes kept in memory/ before go to the notes store on the first start that has none.
  await migrateMemory({ ...env, layout });
  const repositories = await cloneRepositories(ctx, env, rendered, layout);
  const repos = repositories.ready;
  writeWorkdirFiles(runtimeDef, rendered, layout.workDir);
  const runtime = await createRuntime(ctx, runtimeDef);
  const { policy, chatPolicy } = buildPolicies(opts, {
    rendered,
    me,
    team,
    layout,
    toolsets,
    tools,
    extensions,
    capabilities,
  });

  const systemPrompt = buildIdentityPrompt({
    team,
    handle: person,
    ...(role ? { role: { title: role.title, summary: role.summary } } : {}),
  });

  log.info("runtime selected", {
    person,
    runtime: team.integrations.runtime.adapter,
    level: me.level,
    model,
  });

  const usage = usageReporter(ctx, connection, runtime);
  const started = startChat(connection, { env, team, me, role, model, person, log });
  const workspaces = agentWorkspaces(ctx, layout, repositories);
  const loop = workLoop(ctx, {
    ...started,
    connection,
    env,
    layout,
    runtime,
    usage,
    policy,
    chatPolicy,
    systemPrompt,
    repos,
    workspaces,
    addDirs,
    level: me.level,
    model,
  });

  return {
    person,
    team,
    connection,
    loop,
    usage,
    sweeper: workSweeper(ctx, connection, workspaces),
    homeSpace: agentHomeSpace(ctx, layout, connection, workspaces),
    env,
    runtime,
    rendered,
    policy,
    systemPrompt,
    workdir: layout.workDir,
    repos,
    tools: toolStatuses,
    ...(started.chat ? { chat: started.chat } : {}),
  };
}
