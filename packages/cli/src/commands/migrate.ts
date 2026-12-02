import { readFileSync, writeFileSync } from "node:fs";
import { agentRegistry } from "@outstaff/agent";
import {
  formatIssue,
  loadTeamConfig,
  parseTeamConfig,
  parseYaml,
  TEAM_FILE_VERSION,
  type ConfigSource,
  type Level,
  type LocatedIssue,
} from "@outstaff/core";
import { catalogIssue, loadCatalogs, roleRegistry } from "#/catalogs.js";
import { defineCommand } from "#/define.js";
import { loadOptions } from "#/load.js";
import { migrateTeamText } from "#/migrate-team.js";
import type {
  Context,
  GlobalOptions,
  MigrationPlan,
  MigrationProblem,
  MigrationStep,
} from "#/types.js";

/** The level-to-model map of each runtime adapter this build carries. */
const modelsOf = (adapter: string) => agentRegistry().get("runtime", adapter)?.models;

/** What `ost migrate` did, ready to print: nothing written unless `migrated`. */
type Outcome = {
  code: number;
  steps: MigrationStep[];
  problems: MigrationProblem[];
  issues: LocatedIssue[];
  migrated: boolean;
  current: boolean;
};

const failed = (part: Partial<Outcome>): Outcome => ({
  code: 1,
  steps: [],
  problems: [],
  issues: [],
  migrated: false,
  current: false,
  ...part,
});

const CURRENT: Outcome = { ...failed({}), code: 0, current: true };

/** The problem of a step whose level the person's role does not offer yet, if it does not. */
function offeredProblem(s: MigrationStep, offered: Level[]): MigrationProblem[] {
  if (offered.length === 0 || offered.includes(s.level)) {
    return [];
  }

  return [
    {
      handle: s.handle,
      message: `${s.handle} runs on model "${s.model}", which is level "${s.level}" on the runtime adapter "${s.adapter}", but role "${s.role}" does not offer that level yet (it offers ${offered.join(", ")}); set their level by hand.`,
    },
  ];
}

/** Checks the migrated file as a team: its other errors, and levels the roles do not offer yet. */
function checkMigrated(
  ctx: Context,
  plan: MigrationPlan,
  source: ConfigSource,
): Outcome | undefined {
  const yaml = parseYaml(plan.text!);
  const parsed = parseTeamConfig(yaml.value);
  if (!parsed.ok) {
    return failed({
      issues: parsed.issues.map((i) => ({ ...i, file: source.file, ...yaml.locate(i) })),
    });
  }

  const found = loadCatalogs(ctx, parsed.config, source.dir);
  if (!found.ok) {
    return failed({ issues: found.issues.map(catalogIssue) });
  }

  const roles = roleRegistry(found.catalogs);
  const problems = plan.steps.flatMap((s) => offeredProblem(s, roles.get(s.role)?.levels ?? []));
  return problems.length ? failed({ problems }) : undefined;
}

/** Plans the migration of a local version 1 file and writes it when every person can be moved. */
function migrateSource(ctx: Context, source: ConfigSource, issues: LocatedIssue[]): Outcome {
  const plan = migrateTeamText(readFileSync(source.file, "utf8"), modelsOf);
  if (plan.text === undefined) {
    return plan.current ? CURRENT : failed({ issues });
  }

  if (plan.problems.length) {
    return failed({ problems: plan.problems });
  }

  const refused = checkMigrated(ctx, plan, source);
  if (refused) {
    return refused;
  }

  writeFileSync(source.file, plan.text);
  return { ...CURRENT, current: false, migrated: true, steps: plan.steps };
}

async function migrateFile(ctx: Context, options: GlobalOptions): Promise<Outcome> {
  const loaded = await loadTeamConfig(loadOptions(ctx, options));
  if (loaded.ok) {
    return CURRENT;
  }

  if (loaded.source?.kind !== "file") {
    const local = "This command edits files, so --team must be a local path, not a git URL.";
    return loaded.source
      ? failed({ problems: [{ handle: "", message: local }] })
      : failed({ issues: loaded.issues });
  }

  return migrateSource(ctx, loaded.source, loaded.issues);
}

function printText(ctx: Context, outcome: Outcome): void {
  for (const i of outcome.issues) {
    ctx.err(`error    ${formatIssue(i)}\n`);
  }

  for (const p of outcome.problems) {
    ctx.err(`error    ${p.message}\n`);
  }

  if (outcome.current) {
    ctx.out(`The team file is already version ${TEAM_FILE_VERSION}; nothing to migrate.\n`);
  }

  if (!outcome.migrated) {
    return;
  }

  for (const s of outcome.steps) {
    ctx.out(`${s.handle}: model ${s.model} is now level ${s.level}\n`);
  }

  ctx.out(`The team file is now version ${TEAM_FILE_VERSION}. Run \`ost validate\` to check it.\n`);
}

const json = (o: Outcome) => ({
  ok: o.code === 0,
  migrated: o.migrated,
  version: TEAM_FILE_VERSION,
  people: o.steps,
  problems: o.problems,
  errors: o.issues.map((i) => ({ code: i.code, message: i.message })),
});

export const migrate = defineCommand({
  name: "migrate",
  summary: `Move a version 1 team file to version ${TEAM_FILE_VERSION}: each person's model becomes a level.`,
  description: `Rewrites the team file from version 1 to version ${TEAM_FILE_VERSION}, keeping its comments and quoting. Each person's \`model\` becomes the \`level\` their runtime adapter maps to that model (for the Claude runtime: haiku is junior, sonnet is mid, opus is senior, fable is principal), and \`version\` is set to ${TEAM_FILE_VERSION}. A person who already has a level keeps it, and a model next to it is dropped. Nothing is written when a person cannot be moved: a model no level maps to (a full model id instead of the alias), a runtime adapter this build does not have, or a level the person's role does not offer yet (the stock roles offer mid and senior, so haiku and fable are reported). Set those people's level by hand, replacing their model, and run it again. A file that is already version ${TEAM_FILE_VERSION} is left alone.`,
  options: [],
  examples: ["ost migrate", "ost migrate --team ../acme-team", "ost migrate --json"],
  exitCodes: [
    `0: the file was migrated, or is already version ${TEAM_FILE_VERSION}`,
    "1: the file could not be loaded or is not a local file, or a person cannot be moved; nothing was written",
  ],
  async run(ctx, options) {
    const outcome = await migrateFile(ctx, options);
    if (options.json) {
      ctx.out(`${JSON.stringify(json(outcome), null, 2)}\n`);
    } else {
      printText(ctx, outcome);
    }

    return outcome.code;
  },
});
