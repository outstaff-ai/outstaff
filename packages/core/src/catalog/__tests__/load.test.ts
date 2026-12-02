import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { buildContext } from "#/catalog/context.js";
import { parseTeamConfig } from "#/config/parse.js";
import { CatalogError } from "#/catalog/codes.js";
import type { CatalogIssue } from "#/catalog/types.js";
import { loadCatalog } from "#/catalog/load.js";
import { render } from "#/catalog/template.js";
import { parse } from "yaml";
import { CAPABILITIES } from "#/capabilities.js";
import { EXAMPLE_CATALOG_DIR, readAcmeTeam } from "@outstaff/testing.core";

const CATALOG_PKG = fileURLToPath(new URL("../../../../catalog", import.meta.url));
const root = mkdtempSync(join(tmpdir(), "outstaff-catalog-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const infos = (c: { roles: Record<string, { name: string; title: string; summary: string }> }) =>
  Object.values(c.roles).map((r) => ({ name: r.name, title: r.title, summary: r.summary }));

let n = 0;
const GOOD_ROLE = "name: dev\ntitle: Dev\nsummary: Writes code.\npermissions: code\n";

/** Writes a catalog from {relative path: text}; adds a version unless given. */
const make = (files: Record<string, string>): string => {
  const dir = join(root, `c${n++}`);
  for (const [rel, text] of Object.entries({ "package.json": '{"version":"1.2.3"}', ...files })) {
    mkdirSync(join(dir, rel, ".."), { recursive: true });
    writeFileSync(join(dir, rel), text);
  }

  return dir;
};

const role = (name: string, yaml = GOOD_ROLE.replace("name: dev", `name: ${name}`)) => ({
  [`roles/${name}/role.yaml`]: yaml,
  [`roles/${name}/SKILL.md`]: "skill",
});

const issuesOf = (dir: string, opts = {}): CatalogIssue[] => {
  try {
    loadCatalog(dir, opts);
  } catch (e) {
    if (e instanceof CatalogError) {
      return e.issues;
    }

    throw e;
  }

  throw new Error("expected load to fail");
};

describe("loadCatalog on the example role", () => {
  const catalog = loadCatalog(EXAMPLE_CATALOG_DIR);
  it("reads the version, role fields and defaults", () => {
    expect(catalog.version).toBe("0.0.0");
    const r = catalog.roles.example;
    expect(r).toMatchObject({
      title: "Example Role",
      permissions: "readonly",
      needs: ["tracker.issues"],
      optional_needs: ["knowledge.docs"],
    });

    expect(r?.files).toEqual({ skill: "SKILL.md" });
    expect(r?.modes).toEqual([
      { name: "review", when: "A pull request needs a second pair of eyes." },
    ]);

    expect(Object.keys(catalog.process)).toContain("example-lifecycle");
  });

  it("renders the example skill for the acme team", () => {
    const parsed = parseTeamConfig(parse(readAcmeTeam()));
    if (!parsed.ok) {
      throw new Error("acme invalid");
    }

    const ctx = buildContext(parsed.config, { roles: infos(catalog) });
    const out = render(catalog.roles.example!.skill.text, ctx, {
      file: catalog.roles.example!.skill.file,
    });

    expect(out).toContain("The acme team works on Acme Shop.");
    expect(out).toContain("The main repository is shop.");
    expect(out).toContain("- 0: shop\n- 1: infra");
  });
});

describe("the stock roles", () => {
  const catalog = loadCatalog(CATALOG_PKG);
  const LAUNCH = ["pm", "product", "architect", "designer", "developer", "reviewer", "devops"];

  it("ships exactly the seven launch roles", () => {
    expect(Object.keys(catalog.roles).toSorted()).toEqual(LAUNCH.toSorted());
  });

  it("validates every role.yaml against real capabilities and roles", () => {
    for (const r of Object.values(catalog.roles)) {
      for (const need of [...r.needs, ...r.optional_needs]) {
        expect(CAPABILITIES, `${r.name} needs ${need}`).toContain(need);
      }

      for (const e of r.extends ?? []) {
        expect(catalog.roles[e], `${r.name} extends ${e}`).toBeDefined();
      }

      expect(r.skill.text.length).toBeGreaterThan(200);
    }
  });

  const parsed = parseTeamConfig(parse(readAcmeTeam()));
  if (!parsed.ok) {
    throw new Error("acme invalid");
  }

  for (const withTracker of [true, false]) {
    it(`renders every role skill strictly (tracker: ${withTracker})`, () => {
      const base = buildContext(parsed.config, { roles: infos(catalog) });
      const ctx = {
        ...base,
        integrations: {
          ...base.integrations,
          has: { ...base.integrations.has, tracker: withTracker },
        },
      };

      for (const r of Object.values(catalog.roles)) {
        expect(() => render(r.skill.text, ctx, { file: r.skill.file })).not.toThrow();
      }
    });
  }
});

describe("shared catalog files", () => {
  const catalog = loadCatalog(CATALOG_PKG);
  const parsed = parseTeamConfig(parse(readAcmeTeam()));
  if (!parsed.ok) {
    throw new Error("acme invalid");
  }

  const roles = ["pm", "product", "architect", "designer", "developer", "reviewer", "devops"].map(
    (name) => ({ name, title: name, summary: "A role." }),
  );

  const docs = [
    ...Object.values(catalog.process),
    ...Object.values(catalog.references),
    ...Object.values(catalog.templates),
  ];

  it("ships the expected files", () => {
    expect(Object.keys(catalog.process)).toEqual(
      expect.arrayContaining([
        "ticket-lifecycle",
        "work-items",
        "review-loop",
        "merged-feedback",
        "doc-feedback",
        "unblock",
        "merge",
        "hand-back",
        "direct-requests",
      ]),
    );

    expect(Object.keys(catalog.references)).toEqual(
      expect.arrayContaining(["team", "git", "security", "memory", "ost"]),
    );

    expect(Object.keys(catalog.templates)).toEqual(
      expect.arrayContaining(["pull-request", "hand-back"]),
    );
  });

  for (const withTracker of [true, false]) {
    it(`renders every file strictly for acme (tracker: ${withTracker})`, () => {
      const base = buildContext(parsed.config, { roles });
      const ctx = {
        ...base,
        integrations: {
          ...base.integrations,
          has: { ...base.integrations.has, tracker: withTracker },
        },
      };

      for (const d of docs) {
        expect(() => render(d.text, ctx, { file: d.file })).not.toThrow();
      }
    });
  }

  it("never uses a person placeholder", () => {
    const bad = docs.filter((d) => /\{\{[^}]*\bperson\b/.test(d.text)).map((d) => d.file);
    expect(bad).toEqual([]);
  });
});

describe("loadCatalog errors", () => {
  it("accepts a minimal catalog and a version option", () => {
    expect(loadCatalog(make(role("dev"))).roles.dev?.skill.text).toBe("skill");
    expect(
      loadCatalog(make({ "package.json": "{}", ...role("dev") }), { version: "9.9.9" }).version,
    ).toBe("9.9.9");
  });

  it("rejects a directory that is not a catalog", () => {
    expect(issuesOf(join(root, "missing"))[0]).toMatchObject({ code: "catalog.not_found" });
  });

  it("accepts a catalog with only some folders", () => {
    const c = loadCatalog(make({ "references/r.md": "ref" }));
    expect(Object.keys(c.roles)).toEqual([]);
    expect(Object.keys(c.references)).toEqual(["r"]);
    expect(Object.keys(loadCatalog(make({})).roles)).toEqual([]);
  });

  it("requires a version", () => {
    expect(issuesOf(make({ "package.json": "{}", ...role("dev") }))[0]?.code).toBe(
      "catalog.version_missing",
    );
  });

  it("locates yaml syntax errors", () => {
    const [i] = issuesOf(make(role("dev", "name: dev\ntitle: a: b\n")));
    expect(i).toMatchObject({ code: "catalog.yaml_syntax", line: 2 });
    expect(i?.file).toMatch(/roles\/dev\/role\.yaml$/);
  });

  it("locates schema errors by line", () => {
    const issues = issuesOf(
      make(
        role(
          "dev",
          GOOD_ROLE + "needs: [nope.thing]\nbogus: 1\n".replace("needs: [nope.thing]\n", ""),
        ),
      ),
    );

    expect(issues[0]).toMatchObject({ code: "catalog.unknown_key", line: 5 });
    const bad = issuesOf(
      make(role("dev", GOOD_ROLE.replace("permissions: code", "permissions: laser"))),
    );

    expect(bad[0]).toMatchObject({ code: "catalog.invalid_value", line: 4 });
    const cap = issuesOf(
      make(role("dev", GOOD_ROLE + "needs:\n  - tracker.issues\n  - nope.thing\n")),
    );

    expect(cap[0]).toMatchObject({ code: "catalog.invalid_value", line: 7 });
  });

  it("reports a role's default_model as removed: every person names their model", () => {
    const issues = issuesOf(make(role("dev", GOOD_ROLE + "default_model: sonnet\n")));
    expect(issues).toEqual([
      expect.objectContaining({
        code: "catalog.removed_key",
        line: 5,
        message: expect.stringMatching(
          /^default_model: default_model was removed.*people\[\]\.model/,
        ),
      }),
    ]);
  });

  it("reports a role's toolset as removed: the permission profile picks the toolsets", () => {
    const issues = issuesOf(make(role("dev", GOOD_ROLE + "toolset: infra\n")));
    expect(issues).toEqual([
      expect.objectContaining({
        code: "catalog.removed_key",
        line: 5,
        message: expect.stringMatching(
          /^toolset: toolset was removed: the role's permission profile/,
        ),
      }),
    ]);
  });

  it("checks the name against the directory", () => {
    expect(
      issuesOf(make(role("dev", GOOD_ROLE.replace("name: dev", "name: other"))))[0],
    ).toMatchObject({ code: "catalog.name_mismatch", line: 1 });
  });

  it("reports a missing role.yaml and missing md files", () => {
    expect(issuesOf(make({ "roles/x/SKILL.md": "s" }))[0]?.code).toBe("catalog.missing_file");
    const i = issuesOf(make({ "roles/dev/role.yaml": GOOD_ROLE }));
    expect(i[0]).toMatchObject({ code: "catalog.missing_file" });
    expect(i[0]?.message).toContain("skill");
  });

  it("checks extends for unknown roles and cycles", () => {
    const unknown = issuesOf(make({ ...role("dev", GOOD_ROLE + "extends: [ghost]\n") }));
    expect(unknown[0]).toMatchObject({ code: "catalog.unknown_extends", line: 5 });
    const cycle = issuesOf(
      make({
        ...role("a", GOOD_ROLE.replace("name: dev", "name: a") + "extends: [b]\n"),
        ...role("b", GOOD_ROLE.replace("name: dev", "name: b") + "extends: [a]\n"),
      }),
    );

    expect(cycle.some((i) => i.code === "catalog.extends_cycle")).toBe(true);
    expect(issuesOf(make(role("dev", GOOD_ROLE + "extends: [dev]\n")))[0]?.code).toBe(
      "catalog.extends_cycle",
    );
  });

  it("loads a role's levels with a skill each, and none for a role without them", () => {
    const yaml = GOOD_ROLE + "levels:\n  senior: { skill: senior.md }\n  mid: { skill: mid.md }\n";
    const c = loadCatalog(
      make({
        ...role("dev", yaml),
        "roles/dev/mid.md": "m",
        "roles/dev/senior.md": "s",
        ...role("qa"),
      }),
    );

    const dev = c.roles.dev!;
    expect(Object.keys(dev.levelSkills)).toEqual(["mid", "senior"]);
    expect(dev.levelSkills.senior).toMatchObject({ name: "dev/skill.senior", text: "s" });
    expect(dev.skill.name).toBe("dev/skill");
    expect(c.roles.qa!.levelSkills).toEqual({});
  });

  it("rejects an unknown level, a missing level skill and a path outside the role", () => {
    const unknown = issuesOf(make(role("dev", GOOD_ROLE + "levels:\n  staff: { skill: s.md }\n")));
    expect(unknown[0]?.code).toMatch(/^catalog\./);
    expect(unknown[0]?.line).toBe(6);

    const missing = issuesOf(make(role("dev", GOOD_ROLE + "levels:\n  mid: { skill: mid.md }\n")));
    expect(missing[0]).toMatchObject({ code: "catalog.missing_file", line: 6 });
    expect(missing[0]?.message).toContain("mid.md");

    const outside = issuesOf(
      make(role("dev", GOOD_ROLE + "levels:\n  mid: { skill: ../x/mid.md }\n")),
    );

    expect(outside[0]?.message).toContain("inside the role directory");
  });

  it("reports template syntax errors in any markdown file", () => {
    const i = issuesOf(
      make({
        ...role("dev"),
        "process/p.md": "line\n{{#if x}}\nno end\n",
        "references/r.md": "{{ oops",
      }),
    );

    expect(i.map((x) => [x.code, x.line])).toEqual([
      ["catalog.unbalanced_block", 2],
      ["catalog.unclosed_tag", 1],
    ]);

    expect(i[0]?.file).toMatch(/process\/p\.md$/);
  });

  it("loads references and templates and ignores profiles", () => {
    const c = loadCatalog(
      make({
        ...role("dev"),
        "references/r.md": "r",
        "templates/t.md": "t",
        "profiles/x.yaml": "anything",
      }),
    );

    expect(Object.keys(c.references)).toEqual(["r"]);
    expect(Object.keys(c.templates)).toEqual(["t"]);
  });
});
