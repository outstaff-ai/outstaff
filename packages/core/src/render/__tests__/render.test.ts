import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import { afterAll, describe, expect, it } from "vitest";
import { loadCatalog } from "#/catalog/load.js";
import { parseTeamConfig } from "#/config/parse.js";
import type { TeamConfig } from "#/config/types.js";

type Person = TeamConfig["people"][number];
import { EXAMPLE_CATALOG_DIR, readAcmeTeam } from "@outstaff/testing.core";
import { renderPerson, renderTeam, RenderError } from "#/render/render.js";
import { renderToDir } from "#/render/write.js";

const CATALOG_PKG = fileURLToPath(new URL("../../../../catalog", import.meta.url));
const GOLDEN = fileURLToPath(new URL("./__golden__", import.meta.url));
const root = mkdtempSync(join(tmpdir(), "outstaff-render-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const acme: TeamConfig = (() => {
  const r = parseTeamConfig(parse(readAcmeTeam()));
  if (!r.ok) {
    throw new Error(JSON.stringify(r.issues));
  }

  return r.config;
})();

/** The fixture catalog only has the example role, so every acme person plays it. */
const asExample: TeamConfig = {
  ...acme,
  people: acme.people.map((p) => ({ ...p, role: "example", extends: undefined })),
};

const real = loadCatalog(CATALOG_PKG);
const stock = loadCatalog(EXAMPLE_CATALOG_DIR);

let n = 0;
const make = (files: Record<string, string>): string => {
  const dir = join(root, `c${n++}`);
  for (const [rel, text] of Object.entries({ "package.json": '{"version":"1.0.0"}', ...files })) {
    mkdirSync(dirname(join(dir, rel)), { recursive: true });
    writeFileSync(join(dir, rel), text);
  }

  return dir;
};

const role = (name: string, extra = "") =>
  `name: ${name}\ntitle: ${name}\nsummary: s\npermissions: docs\n${extra}`;

const roleFiles = (name: string, extra = "", skill = `skill ${name}`) => ({
  [`roles/${name}/role.yaml`]: role(name, extra),
  [`roles/${name}/SKILL.md`]: skill,
});

const dump = (files: Map<string, string>): string =>
  [...files].map(([p, t]) => `=== ${p} ===\n${t}`).join("\n");

describe("golden output per acme person", () => {
  for (const person of acme.people) {
    it(`${person.handle}`, () => {
      const result = renderPerson({
        team: acme,
        handle: person.handle,
        catalog: real,
        workdir: "/work/dir",
      });

      const file = join(GOLDEN, `${person.handle}.txt`);
      const actual = dump(result.files);
      if (process.env.UPDATE_GOLDEN === "1") {
        mkdirSync(GOLDEN, { recursive: true });
        writeFileSync(file, actual);
      }

      expect(existsSync(file), `missing golden ${file}; run with UPDATE_GOLDEN=1`).toBe(true);
      expect(actual).toBe(readFileSync(file, "utf8"));
    });
  }

  it("hard-codes no commit count or message format; the defaults are worded as defaults", () => {
    for (const person of acme.people) {
      const text = dump(renderPerson({ team: acme, handle: person.handle, catalog: real }).files);
      expect(text).not.toMatch(/one commit|type\(scope\)|fixup|amended onto|squash/i);
      expect(text).not.toMatch(
        /(use|with|from) `templates\/pull-request\.md` (for|\.)|never merge the base|resolve conflicts by rebasing/i,
      );
    }

    const git = renderPerson({ team: acme, handle: "sam", catalog: real }).files.get(
      "references/git.md",
    );

    expect(git).toContain("If the repository says nothing on a point, use these defaults");
  });

  it("leaves the ticket moves the office makes to the office, starting a ticket included", () => {
    for (const person of acme.people) {
      const text = dump(renderPerson({ team: acme, handle: person.handle, catalog: real }).files);
      expect(text).not.toMatch(
        /move the item to `review`|move it here at hand-back|comes back to you as `?active|assign it to yourself|move your ticket to `active`/i,
      );
    }

    const files = (team: TeamConfig) => renderPerson({ team, handle: "sam", catalog: real }).files;

    const sam = files(acme);
    expect(sam.get("process/hand-back.md")).toContain(
      "The office moves the ticket from that status for you",
    );

    expect(sam.get("process/ticket-lifecycle.md")).toContain(
      "Do not make these moves or assignments yourself",
    );

    expect(sam.get("process/work-items.md")).toContain("the instruction it wrote in the journal");

    expect(sam.get("process/work-items.md")).toContain("do not look up again what it already says");

    expect(sam.get("process/ticket-lifecycle.md")).toContain(
      "you start a round on it (the work, review feedback, a comment, a rebase or failing checks), also on a ticket you handed back: it is assigned to you and moves to `active`",
    );
  });

  it("renders the conventions a team states for a repo into the git reference", () => {
    const team = {
      ...acme,
      repos: acme.repos.map((r, i) =>
        i === 0 ? { ...r, conventions: "Squash merge. Titles start with the ticket key." } : r,
      ),
    };

    const git = renderPerson({ team, handle: "sam", catalog: real }).files.get("references/git.md");
    expect(git).toContain("Squash merge. Titles start with the ticket key.");
  });

  it("tells developer and devops to keep the pull request description current after a rebase", () => {
    for (const handle of ["sam", "kofi"]) {
      const files = renderPerson({ team: acme, handle, catalog: real }).files;
      expect(files.get("references/git.md")).toContain(
        "the description must still describe what the branch does now",
      );

      const skill = [...files].find(
        ([path]) => path.endsWith("SKILL.md") && /### rebase/.test(files.get(path) ?? ""),
      );

      expect(skill?.[1], `${handle} has a rebase section`).toContain(
        "Keep the pull request description current",
      );
    }
  });

  it("tells agents to settle the target repository only when the team has more than one", () => {
    const work = (team: TeamConfig) =>
      renderPerson({ team, handle: "sam", catalog: real }).files.get("process/work-items.md");

    expect(acme.repos.length).toBeGreaterThan(1);
    expect(work(acme)).toContain("## Which repository");
    expect(work({ ...acme, repos: acme.repos.slice(0, 1) })).not.toContain("## Which repository");
  });

  it("has no dangling process, reference or template path in any rendered file", () => {
    const roles = Object.keys(real.roles);
    expect(roles.length).toBeGreaterThan(1);
    const teams = [
      acme,
      ...roles.map((r) => ({
        ...acme,
        people: acme.people.map((p) => ({ ...p, role: r, extends: undefined })),
      })),
    ];

    const docPaths = (text: string) =>
      [...text.matchAll(/\/?[\w./-]*\b(?:process|references|templates)\/[\w.-]+\.md\b/g)].map(
        ([path]) => path,
      );

    const dangling: string[] = [];
    for (const team of teams) {
      const handle = team.people[0]!.handle;
      const { files } = renderPerson({ team, handle, catalog: real, workdir: "/work/dir" });
      for (const [file, text] of files) {
        const missing = docPaths(text).filter(
          (path) => !path.startsWith("/work/dir/") || !files.has(path.slice("/work/dir/".length)),
        );

        dangling.push(...missing.map((path) => `${file} -> ${path}`));
      }
    }

    expect([...new Set(dangling)]).toEqual([]);
  });

  describe("levels of the stock roles", () => {
    const roles = Object.keys(real.roles);
    const skillAt = (r: string, level: "mid" | "senior") => {
      const team: TeamConfig = {
        ...acme,
        people: acme.people.map((p) => ({ ...p, role: r, extends: undefined, level })),
      };

      const { files } = renderPerson({ team, handle: team.people[0]!.handle, catalog: real });
      return files.get(`skills/${r}/SKILL.md`)!;
    };

    it("covers the seven roles", () => {
      expect(roles.toSorted()).toEqual([
        "architect",
        "designer",
        "developer",
        "devops",
        "pm",
        "product",
        "reviewer",
      ]);
    });

    it.each(roles)("%s offers mid and senior, senior adding its text after mid's", (r) => {
      expect(Object.keys(real.roles[r]!.levelSkills)).toEqual(["mid", "senior"]);
      const mid = skillAt(r, "mid");
      const senior = skillAt(r, "senior");
      expect(mid).toContain("## Level: mid-level");
      expect(mid).not.toContain("## Level: senior");
      expect(senior.indexOf("## Level: senior")).toBeGreaterThan(
        senior.indexOf("## Level: mid-level"),
      );
    });

    it.each(roles)("%s level skills name no model", (r) => {
      const texts = Object.values(real.roles[r]!.levelSkills).map((d) => d.text);
      expect(texts.filter((t) => /\b(haiku|sonnet|opus|fable)\b/i.test(t))).toEqual([]);
    });
  });

  it("tells every designer to view a canvas before publishing and to answer document threads", () => {
    const team = {
      ...acme,
      people: acme.people.map((p) => ({ ...p, role: "designer", extends: undefined })),
    };

    const files = renderPerson({ team, handle: team.people[0]!.handle, catalog: real }).files;
    expect(files.get("skills/designer/SKILL.md")).toContain("View before you publish");
    expect(files.get("skills/designer/SKILL.md")).toContain("Unknown skill");
    expect(files.get("process/doc-feedback.md")).toContain("Leave no addressed thread unanswered");
    expect(files.get("references/ost.md")).toContain("A denial covers exactly the command");
  });

  it("files a plan's tickets only once a human confirmed it, without blocking the author", () => {
    const files = (handle: string) =>
      renderPerson({ team: acme, handle, catalog: real, workdir: "/work/dir" }).files;

    const architect = files("mira");
    const design = architect.get("skills/architect/SKILL.md") ?? "";
    expect(design).not.toMatch(/Break it into pieces/);
    expect(design).toContain("The breakdown is a section of the design, not tickets yet.");
    expect(design).toContain("List each open decision with the options and your recommendation.");
    expect(design).toContain(
      "File the tickets for the pieces only once a trusted human has confirmed the design, or said it needs no confirmation",
    );

    const lifecycle = architect.get("process/ticket-lifecycle.md") ?? "";
    expect(lifecycle).toContain("## Planning work for others");
    expect(lifecycle).toContain(
      "Until then, keep working: on the plan, on feedback and on other work.",
    );

    // A plan waiting for confirmation does not block its author.
    for (const text of [design, lifecycle]) {
      expect(text).not.toMatch(/hand back as `blocked` \(|file no tickets for it: hand back/);
    }

    // A developer's split of its own ticket for several pull requests is unchanged.
    expect(lifecycle).toContain("Plan the split before you start.");

    const pm = files("priya");
    expect(pm.get("skills/pm/SKILL.md")).toContain('"Planning work for others"');
    // An unblock round starts no new work: a workaround is a proposal for the human.
    expect(pm.get("process/unblock.md")).not.toContain('"Planning work for others"');
    expect(pm.get("process/unblock.md")).toContain(
      "You never commission new work in an unblock round",
    );
  });

  it("has no stale golden files", () => {
    expect(readdirSync(GOLDEN).toSorted()).toEqual(
      acme.people.map((p) => `${p.handle}.txt`).toSorted(),
    );
  });
});

describe("renderPerson", () => {
  it("returns role, profile, layout and normalized text", () => {
    const r = renderPerson({ team: asExample, handle: "sam", catalog: stock });
    expect(r.role).toBe("example");
    expect(r.extends).toEqual([]);
    expect(r.profile).toBe("readonly");
    expect([...r.files.keys()]).toContain("process/example-lifecycle.md");
    expect([...r.files.keys()]).toContain("skills/example/SKILL.md");

    for (const text of r.files.values()) {
      expect(text).not.toContain("\r");
      expect(text.endsWith("\n")).toBe(true);
      expect(text.endsWith("\n\n")).toBe(false);
    }
  });

  it("is deterministic", () => {
    const a = renderPerson({ team: asExample, handle: "mira", catalog: stock });
    const b = renderPerson({ team: asExample, handle: "mira", catalog: stock });
    expect([...a.files]).toEqual([...b.files]);
    expect(a).toEqual(b);
  });

  it("warns about needs the team cannot meet", () => {
    const team = {
      ...asExample,
      integrations: { ...asExample.integrations, tracker: undefined },
    } as TeamConfig;

    const r = renderPerson({ team, handle: "sam", catalog: stock });
    expect(r.warnings.map((w) => w.message)).toEqual([
      'Role "example" needs tracker.issues but the team has no tracker integration.',
    ]);
  });

  it("rejects an unknown person", () => {
    expect(() => renderPerson({ team: asExample, handle: "nobody", catalog: stock })).toThrow(
      /Unknown person "nobody"/,
    );
  });

  it("lets ejected files win over stock files with the same path", () => {
    const ejected = loadCatalog(
      make({
        ...roleFiles("example", "", "ejected {{ team.name }}"),
        "references/guide.md": "ref {{ team.name }}",
      }),
    );

    const r = renderPerson({ team: asExample, handle: "sam", catalog: stock, ejected });
    expect(r.files.get("skills/example/SKILL.md")).toBe(
      "---\nname: example\ndescription: s\n---\n\nejected acme\n",
    );

    expect(r.files.get("references/guide.md")).toBe("ref acme\n");
    expect(r.files.get("process/example-lifecycle.md")).toContain("acme");
  });

  describe("extends", () => {
    const catalog = loadCatalog(
      make({
        ...roleFiles("lead", "extends: [qa]\n"),
        ...roleFiles("dev"),
        ...roleFiles("qa", "extends: [docs]\n"),
        ...roleFiles("docs"),
        ...roleFiles("ops"),
      }),
    );

    const team = (extra?: string[]): TeamConfig => ({
      ...acme,
      people: acme.people.map((p) =>
        p.handle === "sam" ? { ...p, role: "lead", extends: extra } : p,
      ),
    });

    it("orders role first, then person extends, then role extends, deduped and transitive", () => {
      const r = renderPerson({ team: team(["dev", "qa", "ops"]), handle: "sam", catalog });
      expect(r.extends).toEqual(["dev", "qa", "ops", "docs"]);
      expect([...r.files.keys()].filter((k) => k.startsWith("skills/"))).toEqual([
        "skills/dev/SKILL.md",
        "skills/docs/SKILL.md",
        "skills/lead/SKILL.md",
        "skills/ops/SKILL.md",
        "skills/qa/SKILL.md",
      ]);
    });

    it("works without person-level extends", () => {
      expect(renderPerson({ team: team(), handle: "sam", catalog }).extends).toEqual([
        "qa",
        "docs",
      ]);
    });

    it("reports an unknown extended role", () => {
      expect(() => renderPerson({ team: team(["ghost"]), handle: "sam", catalog })).toThrow(
        /extends unknown role "ghost"/,
      );
    });
  });

  describe("levels", () => {
    const levels = "levels:\n  mid: { skill: mid.md }\n  senior: { skill: senior.md }\n";
    const catalog = loadCatalog(
      make({
        ...roleFiles("lead", levels + "extends: [qa]\n", "base {{ team.name }}"),
        "roles/lead/mid.md": "mid skill",
        "roles/lead/senior.md": "senior skill",
        ...roleFiles("qa", "levels:\n  mid: { skill: mid.md }\n"),
        "roles/qa/mid.md": "qa mid skill",
        ...roleFiles("dev"),
      }),
    );

    const team = (level: Person["level"], role = "lead"): TeamConfig => ({
      ...acme,
      people: acme.people.map((p) => {
        const { level: _l, extends: _e, ...rest } = p;
        return p.handle === "sam" ? { ...rest, role, ...(level ? { level } : {}) } : rest;
      }),
    });

    const skillOf = (level: Person["level"], role = "lead") =>
      renderPerson({ team: team(level, role), handle: "sam", catalog }).files.get(
        `skills/${role}/SKILL.md`,
      );

    it("adds every offered level's skill up to the person's, lowest first", () => {
      expect(split(skillOf("senior")!).body).toBe("base acme\n\nmid skill\n\nsenior skill\n");
      expect(split(skillOf("mid")!).body).toBe("base acme\n\nmid skill\n");
      expect(split(skillOf(undefined)!).body).toBe("base acme\n");
    });

    it("adds levels to the person's own role only, not to the roles it extends", () => {
      const r = renderPerson({ team: team("senior"), handle: "sam", catalog });
      expect(r.level).toBe("senior");
      expect(split(r.files.get("skills/qa/SKILL.md")!).body).toBe("skill qa\n");
    });

    it("renders each level once per role and level across the team", () => {
      const levelled: TeamConfig = {
        ...acme,
        people: acme.people.map((p, i) => ({
          ...p,
          role: "lead",
          extends: undefined,
          level: i % 2 ? "mid" : "senior",
        })),
      };

      const out = renderTeam({ team: levelled, catalog });
      const bodies = new Set(
        [...out.values()].map((w) => split(w.files.get("skills/lead/SKILL.md")!).body),
      );

      expect(bodies).toEqual(
        new Set(["base acme\n\nmid skill\n", "base acme\n\nmid skill\n\nsenior skill\n"]),
      );
    });

    it("rejects a level the role does not offer, naming the levels it does", () => {
      expect(() => skillOf("principal")).toThrow(
        /level "principal", which role "lead" does not offer; it offers: mid, senior/,
      );

      expect(() => skillOf("mid", "dev")).toThrow(/role "dev" does not offer; it offers no levels/);
      let error: unknown;
      try {
        skillOf("principal");
      } catch (e) {
        error = e;
      }

      expect((error as RenderError).issues[0]?.code).toBe("catalog.level_not_offered");
    });

    it("reports template errors in a level's skill at its own file", () => {
      const broken = loadCatalog(
        make({
          ...roleFiles("lead", "levels:\n  mid: { skill: mid.md }\n"),
          "roles/lead/mid.md": "ok\n{{ nope }}",
        }),
      );

      expect(() => renderPerson({ team: team("mid"), handle: "sam", catalog: broken })).toThrow(
        /lead\/mid\.md:2:1 catalog\.unknown_placeholder/,
      );
    });
  });

  it("collects every error with positions into one RenderError", () => {
    const catalog = loadCatalog(
      make({
        ...roleFiles("example", "", "ok\n{{ nope.one }}\n"),
        "references/a.md": "line1\n  {{ team.nme }}",
        "templates/b.md": "{{ team.name }} {{ missing }}",
      }),
    );

    let error: unknown;
    try {
      renderPerson({ team: asExample, handle: "sam", catalog });
    } catch (e) {
      error = e;
    }

    expect(error).toBeInstanceOf(RenderError);
    const issues = (error as RenderError).issues.map(
      (i) => `${i.file.split("/").slice(-2).join("/")}:${i.line}:${i.column} ${i.message}`,
    );

    expect(issues).toEqual([
      'example/SKILL.md:2:1 Unknown placeholder "nope.one".',
      'references/a.md:2:3 Unknown placeholder "team.nme".',
      'templates/b.md:1:17 Unknown placeholder "missing".',
    ]);
  });
});

/** Splits a rendered skill into its parsed front matter and body. */
const split = (text: string): { meta: Record<string, unknown>; body: string } => {
  const m = /^---\n([\s\S]*?)---\n\n([\s\S]*)$/.exec(text);
  if (!m) {
    throw new Error(`No front matter in:\n${text}`);
  }

  return { meta: parse(m[1]!) as Record<string, unknown>, body: m[2]! };
};

describe("skill front matter", () => {
  const skillOf = (skill: string, extra = "", summary = "s") => {
    const dir = make({
      "roles/example/role.yaml": role("example", extra).replace(
        "summary: s",
        `summary: ${summary}`,
      ),
      "roles/example/SKILL.md": skill,
    });

    const r = renderPerson({ team: asExample, handle: "sam", catalog: loadCatalog(dir) });
    return r.files.get("skills/example/SKILL.md")!;
  };

  it("starts every stock skill with its role name and summary", () => {
    const team: TeamConfig = {
      ...acme,
      people: acme.people.map((p) => ({ ...p, extends: undefined })),
    };

    for (const person of team.people) {
      const r = renderPerson({ team, handle: person.handle, catalog: real });
      const text = r.files.get(`skills/${person.role}/SKILL.md`)!;
      expect(text.startsWith("---\n")).toBe(true);
      const { meta, body } = split(text);
      expect(meta).toEqual({
        name: person.role,
        description: real.roles[person.role]!.summary,
      });

      expect(body.startsWith("---")).toBe(false);
    }
  });

  it("quotes YAML-special summaries so they round-trip", () => {
    const summary = "'Fix: bugs # and \"things\" - [fast]'";
    const { meta } = split(skillOf("body\n", "", summary));
    expect(meta.description).toBe('Fix: bugs # and "things" - [fast]');
  });

  it("keeps a source description and falls back to the summary without one", () => {
    const own = split(skillOf("---\ndescription: mine\n---\nbody\n"));
    expect(own.meta).toEqual({ name: "example", description: "mine" });
    const none = split(skillOf("---\nallowed-tools: Bash\n---\nbody\n"));
    expect(none.meta.description).toBe("s");
  });

  it("merges source front matter instead of duplicating it", () => {
    const text = skillOf(
      "---\nname: other\ndescription: mine\nallowed-tools: Bash\n---\n# Title\n",
    );

    const { meta, body } = split(text);
    expect(meta).toEqual({ name: "example", description: "mine", "allowed-tools": "Bash" });
    expect(body).toBe("# Title\n");
    expect(text.match(/^---$/gm)).toHaveLength(2);
  });

  it("fails on invalid source front matter with a located error", () => {
    expect(() => skillOf("---\nname: [oops\n---\nbody\n")).toThrow(/catalog\.front_matter_invalid/);
  });

  it("does not treat a leading horizontal rule without a closing marker as front matter", () => {
    const { body } = split(skillOf("---\nnot front matter\n"));
    expect(body).toBe("---\nnot front matter\n");
  });
});

describe("role-level skills", () => {
  it("fails a person placeholder in a skill with a located error", () => {
    const catalog = loadCatalog(
      make({
        ...roleFiles("example", "", "ok\nHi {{ person.name }}\n"),
        "references/r.md": "{{ person.handle }}",
      }),
    );

    let error: unknown;
    try {
      renderPerson({ team: asExample, handle: "sam", catalog });
    } catch (e) {
      error = e;
    }

    expect(error).toBeInstanceOf(RenderError);
    expect(
      (error as RenderError).issues.map(
        (i) => `${i.file.split("/").slice(-2).join("/")}:${i.line}:${i.column} ${i.code}`,
      ),
    ).toEqual([
      "example/SKILL.md:2:4 catalog.unknown_placeholder",
      "references/r.md:1:1 catalog.unknown_placeholder",
    ]);
  });

  it("has no identity in the output", () => {
    const r = renderPerson({ team: asExample, handle: "sam", catalog: stock });
    const skills = [...r.files].filter(([k]) => k.startsWith("skills/")).map(([, t]) => t);
    expect(skills.join("")).not.toContain("Sam Duarte");
  });

  it("gives people with the same role identical files", () => {
    const team = renderTeam({ team: asExample, catalog: stock });
    const sam = team.get("sam")!;
    const noor = team.get("noor")!;
    const shared = [...sam.files.keys()];
    expect(shared.length).toBeGreaterThan(0);
    expect(shared.map((path) => noor.files.get(path))).toEqual(
      shared.map((path) => sam.files.get(path)),
    );

    expect(team.size).toBe(acme.people.length);
    expect(team.get("sam")).toEqual(
      renderPerson({ team: asExample, handle: "sam", catalog: stock }),
    );
  });

  it("reports a role-level error once for the whole team", () => {
    const catalog = loadCatalog(make(roleFiles("example", "", "{{ person.name }}")));
    expect(() => renderTeam({ team: asExample, catalog })).toThrow(RenderError);

    let error: unknown;
    try {
      renderTeam({ team: asExample, catalog });
    } catch (e) {
      error = e;
    }

    expect((error as RenderError).issues).toHaveLength(1);
  });
});

describe("renderToDir", () => {
  it("writes files and refuses a non-empty directory without force", () => {
    const out = join(root, "out");
    const r = renderToDir({ team: asExample, handle: "sam", catalog: stock, out });
    expect(readFileSync(join(out, "skills/example/SKILL.md"), "utf8")).toBe(
      r.files.get("skills/example/SKILL.md"),
    );

    expect(() => renderToDir({ team: asExample, handle: "sam", catalog: stock, out })).toThrow(
      /not empty/,
    );

    expect(() =>
      renderToDir({ team: asExample, handle: "sam", catalog: stock, out, force: true }),
    ).not.toThrow();
  });
});

describe("designer skill: Design canvas", () => {
  const skill = (team: TeamConfig) =>
    renderPerson({ team, handle: "leo", catalog: real }).files.get("skills/designer/SKILL.md")!;

  it("has the canvas guidance, and the no-code rule", () => {
    const text = skill(acme);
    expect(text).toContain("#### The Design canvas");
    expect(text).toContain("`ArtifactComments`");
    expect(text).toContain("link");
    expect(text).toContain("Attach the other exports");
    expect(text).toContain("post a screenshot of each screen and each state to the ticket");
    expect(text).toContain("You do not read code.");
    expect(text).toContain("Do not ask for the code.");
  });

  it("says the agent's direct message on a hand-back only while the team has it on", () => {
    const text = (team: typeof acme) =>
      dump(renderPerson({ team, handle: "priya", catalog: real }).files);

    expect(text(acme)).toContain("your agent sends them your `--message` in chat");
    expect(text(acme)).toContain("your agent sends them your comment in a direct message");
    const off = { ...acme, policies: { ...acme.policies!, notify_handoff: false } };
    expect(text(off)).not.toContain("with the ticket and pull request links after it");
    expect(text(off)).not.toContain("your agent sends them your comment");
  });

  it("drops the canvas guidance when the team switches the canvas off", () => {
    const off = { ...acme, policies: { ...acme.policies!, design: { canvas: false } } };
    expect(skill(off)).not.toContain("Design canvas");
  });
});

describe("reading a linked Design canvas", () => {
  const skills = (team: TeamConfig) =>
    acme.people.flatMap((p) => {
      const files = renderPerson({ team, handle: p.handle, catalog: real }).files;
      return ["developer", "architect", "pm"].flatMap((role) => {
        const text = files.get(`skills/${role}/SKILL.md`);
        return text === undefined ? [] : [[role, text] as const];
      });
    });

  it("tells the developer, architect and PM to read it, and to say when they cannot", () => {
    const found = skills(acme);
    expect(new Set(found.map(([role]) => role))).toEqual(new Set(["developer", "architect", "pm"]));
    for (const [, text] of found) {
      expect(text).toContain('`action: "read"` on its url');
      expect(text).toContain("say so in your hand-back");
    }
  });

  it("drops the guidance when the team switches the canvas off", () => {
    const off = { ...acme, policies: { ...acme.policies!, design: { canvas: false } } };
    for (const [, text] of skills(off)) {
      expect(text).not.toContain("Design canvas");
    }
  });
});
