import { isMap, isPair, isScalar, isSeq, parseDocument, type Scalar, type YAMLMap } from "yaml";
import { LEVELS, TEAM_FILE_VERSION, type LevelModels } from "@outstaff/core";
import type { MigrationPlan, MigrationProblem, MigrationStep } from "./types.js";

// As `ost hire` writes the file.
const OPTIONS = { lineWidth: 0, flowCollectionPadding: false } as const;

type Models = (adapter: string) => LevelModels | undefined;

const text = (node: unknown): string | undefined =>
  isScalar(node) && typeof node.value === "string" ? node.value : undefined;

/** The runtime adapter a person runs on: their own `runtime`, else the team's. */
const adapterOf = (team: YAMLMap, person: YAMLMap): string | undefined =>
  text(person.getIn(["runtime", "adapter"], true)) ??
  text(team.getIn(["integrations", "runtime", "adapter"], true));

/** Turns `model: <x>` into `level: <level>` in place, so its comments and position stay. */
function replaceModel(person: YAMLMap, level: string): void {
  const pair = person.items.find((p) => isPair(p) && text(p.key) === "model");
  if (isScalar(pair?.key) && isScalar(pair.value)) {
    pair.key.value = "level";
    pair.value.value = level;
  }
}

/** One person's step from `model` to `level`, or why it cannot be taken. */
function stepOf(
  team: YAMLMap,
  person: YAMLMap,
  index: number,
  models: Models,
): MigrationStep | MigrationProblem | undefined {
  const handle = text(person.get("handle", true)) ?? `people[${index}]`;
  if (person.has("level")) {
    return undefined;
  }

  const model = text(person.get("model", true));
  if (model === undefined) {
    return { handle, message: `${handle} has no model to migrate; set their level by hand.` };
  }

  const adapter = adapterOf(team, person) ?? "";
  const map = models(adapter);
  if (!map) {
    return {
      handle,
      message: `${handle} runs on the runtime adapter "${adapter}", which this build does not have; set their level by hand.`,
    };
  }

  const level = LEVELS.find((l) => map[l] === model);
  if (!level) {
    const known = LEVELS.flatMap((l) => (map[l] ? [`${map[l]} is ${l}`] : [])).join(", ");
    return {
      handle,
      message: `${handle} runs on model "${model}", which no level of the runtime adapter "${adapter}" maps to (${known}); set their level by hand.`,
    };
  }

  return { handle, role: text(person.get("role", true)) ?? "", model, level, adapter };
}

const isStep = (s: MigrationStep | MigrationProblem): s is MigrationStep => "level" in s;
const isProblem = (s: MigrationStep | MigrationProblem | undefined): s is MigrationProblem =>
  s !== undefined && !isStep(s);

/**
 * Moves a version 1 team file to the current version: each person's `model` becomes the `level` their runtime
 * adapter maps to that model, and `version` is set. Comments, quoting and order stay. A person whose model maps to no
 * level is a problem, and nothing is migrated then.
 */
export function migrateTeamText(source: string, models: Models): MigrationPlan {
  const doc = parseDocument(source);
  const team = doc.contents;
  if (doc.errors.length > 0 || !isMap(team)) {
    return { steps: [], problems: [{ handle: "", message: "The team file is not valid YAML." }] };
  }

  const version = (team.get("version", true) as Scalar | undefined)?.value;
  if (version !== 1) {
    return { steps: [], problems: [], current: version === TEAM_FILE_VERSION };
  }

  const people = team.get("people", true);
  const maps = isSeq(people) ? people.items.filter(isMap) : [];
  const found = maps.map((p, i) => stepOf(team, p as YAMLMap, i, models));
  const steps = found.filter((s) => s !== undefined).filter(isStep);
  const problems = found.filter(isProblem);
  maps.forEach((p, i) => {
    const step = found[i];
    if (!step) {
      // A level set by hand wins over a model left next to it.
      (p as YAMLMap).delete("model");
    } else if (isStep(step)) {
      replaceModel(p as YAMLMap, step.level);
    }
  });

  doc.set("version", TEAM_FILE_VERSION);
  return { steps, problems, text: doc.toString(OPTIONS) };
}
