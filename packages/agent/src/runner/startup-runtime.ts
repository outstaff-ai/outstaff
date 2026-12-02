import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { grantTokenKeys, networkGrants, type RenderedWorkdir, type Runtime } from "@outstaff/core";
import { selectRuntime } from "./runtime-select.js";
import type { RuntimeAdapter, StartupContext } from "./startup.types.js";

/**
 * The runtime adapter the person runs on and the model their level maps to there; one this build does not have, that
 * cannot enforce a policy or that maps no model to the level is a startup error.
 */
export function runtimeAdapter({ opts, team, me }: StartupContext): {
  def: RuntimeAdapter;
  model: string;
} {
  const { def, model } = selectRuntime(opts.registry, team, me);
  return { def, model };
}

/** Writes the rendered working files, laid out the way the runtime expects them. */
export function writeWorkdirFiles(def: RuntimeAdapter, rendered: RenderedWorkdir, workDir: string) {
  const files = def.workdirLayout ? def.workdirLayout(rendered.files) : rendered.files;
  for (const [path, text] of files) {
    const target = join(workDir, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, text);
  }
}

/**
 * What the runtime keeps out of the session's environment: the secrets (the agent token, grant tokens and adapter
 * secrets), out of the model's reach, and the agent's own process settings, which a team's commands must not inherit.
 */
function runtimeScrubKeys({ opts, team, me, ownEnvKeys }: StartupContext): string[] {
  const network = networkGrants(team, me);

  return [
    ...new Set([
      "OUTSTAFF_AGENT_TOKEN",
      ...grantTokenKeys(network),
      ...opts.registry.list().flatMap((d) => d.secrets("person").map((s) => s.key)),
      ...ownEnvKeys,
    ]),
  ];
}

export async function createRuntime(ctx: StartupContext, def: RuntimeAdapter): Promise<Runtime> {
  const { team, secrets, log } = ctx;
  const { adapter: _adapter, ...rawOptions } = team.integrations.runtime;

  return (await def.create({
    options: def.options.parse(rawOptions),
    secrets,
    scrubKeys: runtimeScrubKeys(ctx),
    team,
    log,
    fetch,
    now: () => new Date(),
  })) as Runtime;
}
