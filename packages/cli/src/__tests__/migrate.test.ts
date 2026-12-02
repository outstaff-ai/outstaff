import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ACME_TEAM_FILE, copyAcmePolicies } from "@outstaff/testing.core";
import { migrateTeamText } from "#/migrate-team.js";
import { run } from "#/program.js";
import type { Context } from "#/types.js";

const root = realpathSync(mkdtempSync(join(tmpdir(), "ost-migrate-")));
let n = 0;

const current = readFileSync(ACME_TEAM_FILE, "utf8");

/** The acme team as a version 1 file: a model per person, as the Claude runtime names it. */
const v1 = current
  .replace(/^version: 2$/m, "version: 1")
  .replaceAll("    level: mid\n", "    model: sonnet # the default tier\n")
  .replaceAll("    level: senior\n", "    model: opus\n");

function project(team: string) {
  const dir = join(root, `p${n++}`);
  mkdirSync(join(dir, ".outstaff"), { recursive: true });
  writeFileSync(join(dir, ".outstaff", "team.yaml"), team);
  copyAcmePolicies(join(dir, ".outstaff"));
  return dir;
}

const teamOf = (dir: string) => readFileSync(join(dir, ".outstaff", "team.yaml"), "utf8");

async function ost(cwd: string, args: string[]) {
  let out = "";
  let err = "";
  const ctx: Context = {
    cwd,
    env: {},
    out: (t) => void (out += t),
    err: (t) => void (err += t),
    gitOrigin: () => undefined,
  };

  const code = await run(args, ctx);
  return { code, out, err };
}

describe("ost migrate", () => {
  it("moves each person's model to the level their runtime maps it to, keeping comments, and bumps the version", async () => {
    const dir = project(v1);
    expect((await ost(dir, ["validate"])).code).toBe(1);

    const r = await ost(dir, ["migrate"]);
    expect(r.err).toBe("");
    expect(r.code).toBe(0);
    expect(r.out).toContain("mira: model opus is now level senior\n");
    expect(r.out).toContain("sam: model sonnet is now level mid\n");
    expect(r.out).toContain("The team file is now version 2.");
    expect(teamOf(dir)).toBe(
      current.replaceAll("    level: mid\n", "    level: mid # the default tier\n"),
    );

    const validated = await ost(dir, ["validate"]);
    expect(validated.out).toContain("0 errors");
    expect(validated.code).toBe(0);
  });

  it("leaves a current file alone", async () => {
    const dir = project(current);
    const r = await ost(dir, ["migrate"]);
    expect(r.code).toBe(0);
    expect(r.out).toBe("The team file is already version 2; nothing to migrate.\n");
    expect(teamOf(dir)).toBe(current);
  });

  it("reports haiku and fable as levels the role does not offer yet, and writes nothing", async () => {
    const team = v1
      .replace(
        "    role: pm\n    model: sonnet # the default tier\n",
        "    role: pm\n    model: haiku\n",
      )
      .replace("    role: architect\n    model: opus\n", "    role: architect\n    model: fable\n");

    const dir = project(team);
    const r = await ost(dir, ["migrate"]);
    expect(r.code).toBe(1);
    expect(r.err).toBe(
      [
        'error    priya runs on model "haiku", which is level "junior" on the runtime adapter "claude-agent-sdk", but role "pm" does not offer that level yet (it offers mid, senior); set their level by hand.',
        'error    mira runs on model "fable", which is level "principal" on the runtime adapter "claude-agent-sdk", but role "architect" does not offer that level yet (it offers mid, senior); set their level by hand.',
        "",
      ].join("\n"),
    );

    expect(teamOf(dir)).toBe(team);
  });

  it("reports a model no level maps to, in JSON, and writes nothing", async () => {
    const team = v1.replace("    model: opus\n", "    model: claude-opus-4-1\n");
    const dir = project(team);
    const r = await ost(dir, ["migrate", "--json"]);
    expect(r.code).toBe(1);
    expect(JSON.parse(r.out)).toMatchObject({
      ok: false,
      migrated: false,
      problems: [
        {
          handle: "mira",
          message: expect.stringContaining(
            'mira runs on model "claude-opus-4-1", which no level of the runtime adapter "claude-agent-sdk" maps to (haiku is junior, sonnet is mid, opus is senior, fable is principal)',
          ),
        },
      ],
    });

    expect(teamOf(dir)).toBe(team);
  });

  it("prints the load errors of a file it cannot read as a team", async () => {
    const dir = project(current.replace(/^version: 2$/m, "version: 7"));
    const r = await ost(dir, ["migrate"]);
    expect(r.code).toBe(1);
    expect(r.err).toContain("schema.invalid_value: Must be 2.");
  });

  it("stops on other errors in the migrated file and writes nothing", async () => {
    const team = v1.replace("team:\n", "team:\n  colour: red\n");
    const dir = project(team);
    const r = await ost(dir, ["migrate"]);
    expect(r.code).toBe(1);
    expect(r.err).toMatch(/team\.yaml:\d+:\d+ schema\.unknown_key/);
    expect(teamOf(dir)).toBe(team);
  });
});

describe("migrateTeamText", () => {
  const claude = { junior: "haiku", mid: "sonnet", senior: "opus", principal: "fable" };
  const models = (adapter: string) => (adapter === "claude-agent-sdk" ? claude : undefined);
  const team = (people: string) =>
    `version: 1\nintegrations:\n  runtime: { adapter: claude-agent-sdk }\npeople:\n${people}`;

  it("keeps a level set by hand and drops the model next to it", () => {
    const plan = migrateTeamText(
      team("  - { handle: sam, level: senior, model: sonnet }\n"),
      models,
    );

    expect(plan).toEqual({
      steps: [],
      problems: [],
      text: "version: 2\nintegrations:\n  runtime: {adapter: claude-agent-sdk}\npeople:\n  - {handle: sam, level: senior}\n",
    });
  });

  it("follows a person's own runtime, and names what it cannot move", () => {
    const plan = migrateTeamText(
      team(
        [
          "  - { handle: sam, role: developer, model: opus, runtime: { adapter: acme-alt } }",
          "  - { handle: noor, role: developer }",
          "  - { role: developer, model: sonnet }",
          "",
        ].join("\n"),
      ),
      models,
    );

    expect(plan.problems).toEqual([
      {
        handle: "sam",
        message:
          'sam runs on the runtime adapter "acme-alt", which this build does not have; set their level by hand.',
      },
      { handle: "noor", message: "noor has no model to migrate; set their level by hand." },
    ]);

    expect(plan.steps).toEqual([
      {
        handle: "people[2]",
        role: "developer",
        model: "sonnet",
        level: "mid",
        adapter: "claude-agent-sdk",
      },
    ]);
  });

  it("refuses text that is not a YAML mapping", () => {
    expect(migrateTeamText("- a\n- b\n", models).problems).toEqual([
      { handle: "", message: "The team file is not valid YAML." },
    ]);
  });

  it("does not touch a file of another version", () => {
    expect(migrateTeamText("version: 3\npeople: []\n", models)).toEqual({
      steps: [],
      problems: [],
      current: false,
    });
  });
});
