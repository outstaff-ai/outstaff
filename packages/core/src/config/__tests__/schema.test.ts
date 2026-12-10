import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import {
  buildTeamJsonSchema,
  clearAdapterOptions,
  parseTeamConfig,
  registerAdapterOptions,
  validateAdapterOptions,
  type TeamConfigInput,
} from "#/index.js";

const valid = (): TeamConfigInput => ({
  version: 2,
  team: { name: "acme", product: "Acme Cloud", description: "The Acme product team." },
  humans: [
    { name: "Alex Doe", identities: { vcs: "alex-doe", chat: "U123", email: "alex@acme.example" } },
  ],
  catalog: { version: "1.0.0" },
  repos: [
    { name: "app", url: "github.com/acme/app", kind: "primary" },
    {
      name: "standards",
      url: "https://github.com/acme/standards",
      kind: "baseline",
      default_branch: "trunk",
    },
    { name: "infra", url: "git@github.com:acme/infra.git", kind: "infra" },
  ],
  people: [
    {
      handle: "ada",
      name: "Ada",
      pronouns: "she/her",
      role: "backend-engineer",
      level: "mid",
      repos: { app: "write", "kind:baseline": "read" },
    },
    {
      handle: "bo",
      name: "Bo",
      role: "frontend-engineer",
      extends: ["a11y"],
      level: "mid",
      repos: { app: "write" },
    },
    {
      handle: "cy",
      name: "Cy",
      role: "qa-engineer",
      level: "mid",
      repos: { "*": "read" },
      avatar: { seed: "cy" },
    },
    {
      handle: "di",
      name: "Di",
      role: "devops-engineer",
      level: "mid",
      repos: { infra: "write", "kind:infra": "write" },
    },
    {
      handle: "ed",
      name: "Ed",
      role: "tech-writer",
      level: "mid",
      repos: {},
      avatar: { url: "https://acme.example/ed.png" },
    },
  ],
  integrations: {
    chat: { adapter: "slack" },
    vcs: { adapter: "github" },
    runtime: { adapter: "claude-agent-sdk" },
    tracker: { adapter: "linear", project: "ACME" },
    knowledge: { adapter: "notion" },
    avatars: { adapter: "dicebear" },
  },
  email: { pattern: "{handle}@acme.example" },
  office: { events: "webhook", poll_interval_seconds: 30 },
  workflow: { statuses: { review: "In Review" }, needs_human_label: "hold" },
  policies: {
    agent_loop_guard: { max_runs_per_subject_per_hour: 6 },
    usage: { defer_scheduled_at: 0.5, pause_automatic_at: 0.9 },
    messages: { max_lines: 5, always_link: false, omit: ["ci"] },
  },
});

const bad = (mutate: (c: any) => void) => {
  const c: any = valid();
  mutate(c);
  const r = parseTeamConfig(c);
  if (r.ok) {
    throw new Error("expected failure");
  }

  return r.issues;
};

describe("parseTeamConfig", () => {
  it("accepts a full config", () => {
    expect(parseTeamConfig(valid()).ok).toBe(true);
  });

  it("applies defaults", () => {
    const r = parseTeamConfig({
      version: 2,
      team: { name: "acme" },
      catalog: { version: "1.0.0" },
      repos: [{ name: "app", url: "github.com/acme/app", kind: "primary" }],
      people: [{ handle: "ada", name: "Ada", role: "r", level: "mid" }],
      integrations: { chat: { adapter: "a" }, vcs: { adapter: "b" }, runtime: { adapter: "c" } },
      office: {},
      workflow: {},
      policies: {},
    });

    if (!r.ok) {
      throw new Error(JSON.stringify(r.issues));
    }

    expect(r.config.catalog.path).toBe("catalog");
    expect(r.config.repos[0]?.default_branch).toBe("main");
    expect(r.config.people[0]?.repos).toEqual({});
    expect(r.config.office).toEqual({ events: "poll", poll_interval_seconds: 60 });
    expect(r.config.workflow).toEqual({});
    expect(r.config.policies).toEqual({
      agent_loop_guard: { max_runs_per_subject_per_hour: 12 },
      usage: { defer_scheduled_at: 0.85, pause_automatic_at: 0.95 },
      acknowledge: { chat: true, vcs: true },
      feedback: { follow_up_round: true, from: "humans_and_teammates" },
      hand_back: { blocked_notify: "pm", fallback: "first_human" },
      review: {
        peers: {
          developer: ["developer", "architect"],
          devops: ["devops", "architect"],
          architect: ["architect", "developer"],
        },
        paths: {},
        max_rounds: 3,
      },
      tickets: { prs_per_ticket: "one" },
      backlog: { capacity: true, repropose_days: 7 },
      notify_handoff: true,
      pull_ready: true,
      recheck_blocked: true,
      merge: { on_approval: false, approvers: ["humans"] },
      merge_checks: { wait_for_start_minutes: 5, timeout_minutes: 120, settle_minutes: 2 },
      reconcile: { every: "2h", stale_hours: 48 },
      unblock: { remind_after: 2 },
      retry: { base_minutes: 1, cap_minutes: 30, max_failures: 3 },
      messages: { max_lines: 3, always_link: true, omit: ["ci", "mergeability", "hashes"] },
      chat: { parallel_sessions: 2, profile: true, catch_up_hours: 24 },
      design: { canvas: true },
    });
  });

  it("requires a wss:// link url when link actions are on", () => {
    const link = (url: string, actions: boolean) =>
      parseTeamConfig({ ...valid(), link: { url, actions } }).ok;

    expect(link("ws://ops.acme.example/link", false)).toBe(true);
    expect(link("ws://ops.acme.example/link", true)).toBe(false);
    expect(link("wss://ops.acme.example/link", true)).toBe(true);
  });

  it("keeps what the team sets in policies and fills the rest with defaults", () => {
    const r = parseTeamConfig({
      ...valid(),
      policies: {
        acknowledge: { vcs: false },
        hand_back: { blocked_notify: "agent" },
        feedback: { from: "humans" },
      },
    });

    if (!r.ok) {
      throw new Error(JSON.stringify(r.issues));
    }

    expect(r.config.policies?.acknowledge).toEqual({ chat: true, vcs: false });
    expect(r.config.policies?.hand_back).toEqual({
      blocked_notify: "agent",
      fallback: "first_human",
    });

    expect(r.config.policies?.feedback).toEqual({ follow_up_round: true, from: "humans" });
  });

  it("keeps policies.review.peers as written: {} turns peer review off, and a partial map is not merged", () => {
    const off = parseTeamConfig({ ...valid(), policies: { review: { peers: {} } } });
    const some = parseTeamConfig({
      ...valid(),
      policies: { review: { peers: { devops: ["architect"] } } },
    });

    expect(off.ok && off.config.policies?.review).toEqual({ peers: {}, paths: {}, max_rounds: 3 });
    expect(some.ok && some.config.policies?.review).toEqual({
      peers: { devops: ["architect"] },
      paths: {},
      max_rounds: 3,
    });
  });

  it("takes policies.review.paths: a glob mapped to the roles that review the files it matches", () => {
    const paths = { "infra/**": ["devops"], "charts/**": ["devops", "architect"] };
    const ok = parseTeamConfig({ ...valid(), policies: { review: { paths } } });
    expect(ok.ok && ok.config.policies?.review.paths).toEqual(paths);
    for (const bad of [{ "infra/**": [] }, { "": ["devops"] }, { "infra/**": "devops" }]) {
      expect(parseTeamConfig({ ...valid(), policies: { review: { paths: bad } } }).ok).toBe(false);
    }
  });

  it("takes policies.review.max_rounds, a whole number of at least one", () => {
    const five = parseTeamConfig({ ...valid(), policies: { review: { max_rounds: 5 } } });
    expect(five.ok && five.config.policies?.review.max_rounds).toBe(5);
    for (const max_rounds of [0, 1.5]) {
      expect(bad((c) => (c.policies = { review: { max_rounds } }))[0]).toMatchObject({
        path: ["policies", "review", "max_rounds"],
      });
    }
  });

  it("rejects an unknown switch and a value outside a switch's choices", () => {
    expect(bad((c) => (c.policies = { acknowledge: { slack: true } }))).toEqual([
      expect.objectContaining({
        path: ["policies", "acknowledge", "slack"],
        code: "schema.unknown_key",
      }),
    ]);

    expect(bad((c) => (c.policies = { deploy: { on_approval: true } }))).toEqual([
      expect.objectContaining({ path: ["policies", "deploy"], code: "schema.unknown_key" }),
    ]);

    expect(bad((c) => (c.policies = { review: { peers: { developer: [] } } }))[0]).toMatchObject({
      path: ["policies", "review", "peers", "developer"],
    });

    expect(
      bad((c) => (c.policies = { hand_back: { blocked_notify: "everyone" } }))[0],
    ).toMatchObject({ path: ["policies", "hand_back", "blocked_notify"] });

    expect(bad((c) => (c.policies = { feedback: { from: "agents" } }))[0]).toMatchObject({
      path: ["policies", "feedback", "from"],
    });
  });

  it("names what replaced each key the event pipeline made obsolete", () => {
    const removed = (mutate: (c: any) => void) =>
      bad(mutate).map((i) => [i.path.join("."), i.code, i.message]);

    const cases: [(c: any) => void, string, string][] = [
      [(c) => (c.office = { pipeline: "live" }), "office.pipeline", "It always runs"],
      [
        (c) => (c.policies = { feedback: { merged_prs: false } }),
        "policies.feedback.merged_prs",
        "merged_feedback_to_author",
      ],
      [
        (c) => (c.policies = { feedback: { doc_comments: false } }),
        "policies.feedback.doc_comments",
        "doc_comment_to_agent",
      ],
      [
        (c) => (c.policies = { feedback: { ticket_comments: false } }),
        "policies.feedback.ticket_comments",
        "ticket_comment_to_last_worker",
      ],
      [
        (c) => (c.policies = { feedback: { mentions: false } }),
        "policies.feedback.mentions",
        "wakes that agent",
      ],
      [
        (c) => (c.policies = { hand_back: { reassign: "none" } }),
        "policies.hand_back.reassign",
        "hand_back_done",
      ],
      [
        (c) => (c.policies = { conflicts: { follow_up: false } }),
        "policies.conflicts",
        "rebase_to_author",
      ],
      [
        (c) => (c.policies = { retry: { on_signal: false } }),
        "policies.retry.on_signal",
        "new round",
      ],
      [
        (c) => (c.policies = { tickets: { start_moves_active: false } }),
        "policies.tickets.start_moves_active",
        "moves its ticket to active",
      ],
    ];

    for (const [mutate, path, hint] of cases) {
      const [[at, code, message]] = removed(mutate) as [[string, string, string]];
      expect(at).toBe(path);
      expect(code).toBe("schema.removed_key");
      expect(message).toContain("decision 0018");
      expect(message).toContain(hint);
    }
  });

  it("says the loop guard's per-item limit was renamed to a per-subject one", () => {
    const [issue] = bad(
      (c) => (c.policies = { agent_loop_guard: { max_runs_per_item_per_hour: 6 } }),
    );

    expect(issue).toMatchObject({
      path: ["policies", "agent_loop_guard", "max_runs_per_item_per_hour"],
      code: "schema.removed_key",
      message: expect.stringContaining("renamed to max_runs_per_subject_per_hour"),
    });
  });

  it("accepts policies.merge and rejects a bad approver, method or repo", () => {
    const ok = parseTeamConfig({
      ...valid(),
      policies: {
        merge: {
          on_approval: true,
          approvers: ["humans", "human:ada", "role:reviewer", "acme-rex"],
          method: "squash",
          repos: ["app"],
        },
      },
    });

    expect(ok.ok).toBe(true);
    expect(bad((c) => (c.policies = { merge: { approvers: ["role:Bad Role"] } }))[0]).toMatchObject(
      { path: ["policies", "merge", "approvers", 0] },
    );

    expect(bad((c) => (c.policies = { merge: { method: "rebase" } }))[0]).toMatchObject({
      path: ["policies", "merge", "method"],
    });

    expect(bad((c) => (c.policies = { merge: { repos: ["nope"] } }))).toEqual([
      expect.objectContaining({
        path: ["policies", "merge", "repos", 0],
        code: "policies.merge_unknown_repo",
      }),
    ]);
  });

  it("reports wrong types with the exact path", () => {
    expect(bad((c) => (c.team.name = 5))).toEqual([
      { path: ["team", "name"], code: "schema.invalid_type", message: expect.any(String) },
    ]);
  });

  it("names a person without a level and shows an example", () => {
    const message =
      'Person "bo" has no level. Every person needs one, for example `level: mid`: the runtime picks the model from it.';

    expect(bad((c) => delete c.people[1].level)).toEqual([
      { path: ["people", 1, "level"], code: "people.missing_level", message },
    ]);

    expect(
      bad((c) => {
        delete c.people[1].level;
        delete c.people[1].handle;
      }).map((i) => i.message),
    ).toContain(message.replace('"bo"', "people[1]"));

    expect(bad((c) => (c.people[1].level = "staff"))).toEqual([
      { path: ["people", 1, "level"], code: "schema.invalid_value", message: expect.any(String) },
    ]);
  });

  it("says model was removed and points to level and the migration", () => {
    expect(bad((c) => (c.people[1].model = "sonnet"))).toEqual([
      {
        path: ["people", 1, "model"],
        code: "schema.removed_key",
        message: expect.stringMatching(/set people\[\]\.level instead/),
      },
    ]);
  });

  it("rejects unsupported versions, and tells a version 1 file to run the migration", () => {
    expect(bad((c) => (c.version = 3))[0]).toEqual({
      path: ["version"],
      code: "schema.invalid_value",
      message: "Must be 2.",
    });

    expect(bad((c) => (c.version = 1))[0]).toEqual({
      path: ["version"],
      code: "schema.invalid_value",
      message: expect.stringContaining(
        "Set version to 2 and replace each person's model with a level",
      ),
    });
  });

  it("reports unknown keys one by one", () => {
    expect(bad((c) => (c.repos[1].colour = "red"))).toEqual([
      { path: ["repos", 1, "colour"], code: "schema.unknown_key", message: expect.any(String) },
    ]);
  });

  it("rejects bad slugs and URLs", () => {
    expect(bad((c) => (c.team.name = "1Acme"))[0]).toMatchObject({
      path: ["team", "name"],
      code: "schema.invalid_format",
    });

    expect(bad((c) => (c.people[0].handle = "x".repeat(31)))[0]).toMatchObject({
      path: ["people", 0, "handle"],
      code: "schema.too_big",
    });

    expect(bad((c) => (c.repos[0].url = "nonsense"))[0]).toMatchObject({
      path: ["repos", 0, "url"],
      code: "schema.invalid_format",
    });
  });

  it("requires at least one identity per human", () => {
    expect(bad((c) => (c.humans[0].identities = {}))[0]).toMatchObject({
      path: ["humans", 0, "identities"],
    });
  });

  it("rejects an invalid catalog version", () => {
    expect(bad((c) => (c.catalog.version = "^1.0.0"))).toEqual([
      {
        path: ["catalog", "version"],
        code: "catalog.invalid_version",
        message: expect.any(String),
      },
    ]);
  });

  it("rejects non-exact catalog versions", () => {
    for (const v of ["v1.0.0", ">=1.0.0", "1.x", "1.0", " 1.0.0"]) {
      expect(bad((c) => (c.catalog.version = v)).map((i) => i.code)).toEqual([
        "catalog.invalid_version",
      ]);
    }
  });

  it("accepts prerelease catalog versions", () => {
    const c = valid();
    c.catalog.version = "1.0.0-rc.1";
    expect(parseTeamConfig(c).ok).toBe(true);
  });

  it("requires at least one repo", () => {
    expect(bad((c) => (c.repos = []))[0]).toMatchObject({
      path: ["repos"],
      code: "schema.too_small",
    });
  });

  it("accepts repo checks and rejects empty or too many", () => {
    const ok = parseTeamConfig(
      (() => {
        const c: any = valid();
        c.repos[0].checks = ["pnpm lint"];
        return c;
      })(),
    );

    expect(ok.ok).toBe(true);
    expect(bad((c) => (c.repos[0].checks = [" "]))[0]).toMatchObject({
      path: ["repos", 0, "checks", 0],
    });

    expect(bad((c) => (c.repos[0].checks = []))[0]).toMatchObject({ path: ["repos", 0, "checks"] });
    expect(
      bad((c) => (c.repos[0].checks = Array.from({ length: 11 }, (_, i) => `c${i}`)))[0],
    ).toMatchObject({ path: ["repos", 0, "checks"] });
  });

  it("accepts repo conventions and instructions, and rejects paths outside the repository", () => {
    const ok = parseTeamConfig(
      (() => {
        const c: any = valid();
        c.repos[0].conventions = "Squash merge. Titles start with the ticket key.";
        c.repos[0].instructions = ["CLAUDE.md", "docs/agents.md"];
        return c;
      })(),
    );

    expect(ok.ok).toBe(true);
    expect(bad((c) => (c.repos[0].conventions = "  "))[0]).toMatchObject({
      path: ["repos", 0, "conventions"],
    });

    expect(bad((c) => (c.repos[0].instructions = ["../secrets.md"]))[0]).toMatchObject({
      path: ["repos", 0, "instructions", 0],
    });

    expect(bad((c) => (c.repos[0].instructions = ["/etc/passwd"]))[0]).toMatchObject({
      path: ["repos", 0, "instructions", 0],
    });

    expect(bad((c) => (c.repos[0].instructions = []))[0]).toMatchObject({
      path: ["repos", 0, "instructions"],
    });
  });

  it("rejects duplicate repo names", () => {
    expect(
      bad((c) => {
        c.repos[2].name = "app";
        c.people[3].repos = {};
      }),
    ).toEqual([
      { path: ["repos", 2, "name"], code: "repos.duplicate_name", message: expect.any(String) },
    ]);
  });

  it("allows at most one primary repo", () => {
    expect(bad((c) => (c.repos[2].kind = "primary"))).toEqual([
      { path: ["repos", 2, "kind"], code: "repos.multiple_primary", message: expect.any(String) },
    ]);
  });

  it("rejects duplicate handles", () => {
    expect(bad((c) => (c.people[3].handle = "ada"))).toEqual([
      {
        path: ["people", 3, "handle"],
        code: "people.duplicate_handle",
        message: expect.any(String),
      },
    ]);
  });

  it("rejects malformed grant keys and values", () => {
    expect(bad((c) => (c.people[0].repos = { "kind:other2": "read" }))).toEqual([
      {
        path: ["people", 0, "repos", "kind:other2"],
        code: "people.invalid_grant_key",
        message: expect.any(String),
      },
    ]);

    expect(bad((c) => (c.people[0].repos = { app: "admin" }))[0]).toMatchObject({
      path: ["people", 0, "repos", "app"],
      code: "schema.invalid_value",
    });
  });

  it("rejects grants to unknown repos", () => {
    expect(bad((c) => (c.people[1].repos = { nope: "read" }))).toEqual([
      {
        path: ["people", 1, "repos", "nope"],
        code: "people.unknown_repo",
        message: expect.any(String),
      },
    ]);
  });

  it("checks the shared usage groups", () => {
    const people = (c: any) => c.people.map((p: any) => p.handle);
    const ok = parseTeamConfig(
      (() => {
        const c: any = valid();
        c.policies = { usage: { shared: [people(c)] } };
        return c;
      })(),
    );

    expect(ok.ok).toBe(true);

    expect(bad((c) => (c.policies = { usage: { shared: [[people(c)[0], "ghost"]] } }))).toEqual([
      {
        path: ["policies", "usage", "shared", 0, 1],
        code: "policies.usage_shared_unknown_person",
        message: expect.any(String),
      },
    ]);

    expect(
      bad(
        (c) => (c.policies = { usage: { shared: [people(c), [people(c)[0], people(c)[1]]] } }),
      )[0],
    ).toMatchObject({ code: "policies.usage_shared_overlap" });

    expect(bad((c) => (c.policies = { usage: { shared: [[people(c)[0]]] } }))[0]).toMatchObject({
      code: "schema.too_small",
    });
  });

  it("requires the {handle} placeholder in the email pattern", () => {
    expect(bad((c) => (c.email.pattern = "team@acme.example"))).toEqual([
      {
        path: ["email", "pattern"],
        code: "email.missing_placeholder",
        message: expect.any(String),
      },
    ]);
  });

  it("bounds the stale-poll warning", () => {
    expect(bad((c) => (c.office.poll_warn_after_minutes = 0))[0]).toMatchObject({
      path: ["office", "poll_warn_after_minutes"],
      code: "schema.too_small",
    });
  });

  it("bounds the poll interval", () => {
    expect(bad((c) => (c.office.poll_interval_seconds = 5))[0]).toMatchObject({
      path: ["office", "poll_interval_seconds"],
      code: "schema.too_small",
    });
  });

  it("checks status names and loop guard bounds", () => {
    expect(bad((c) => (c.workflow.statuses = { wip: "x" }))[0]).toMatchObject({
      path: ["workflow", "statuses", "wip"],
    });

    expect(
      bad((c) => (c.policies.agent_loop_guard.max_runs_per_subject_per_hour = 0))[0],
    ).toMatchObject({
      path: ["policies", "agent_loop_guard", "max_runs_per_subject_per_hour"],
      code: "schema.too_small",
    });
  });

  it("requires defer threshold <= pause threshold", () => {
    expect(
      bad((c) => (c.policies.usage = { defer_scheduled_at: 0.99, pause_automatic_at: 0.9 })),
    ).toEqual([
      {
        path: ["policies", "usage", "defer_scheduled_at"],
        code: "policies.usage_threshold_order",
        message: expect.any(String),
      },
    ]);
  });

  it("checks the retry policy", () => {
    expect(
      bad((c) => (c.policies.retry = { base_minutes: 40, cap_minutes: 30, max_failures: 3 })),
    ).toEqual([
      {
        path: ["policies", "retry", "base_minutes"],
        code: "policies.retry_backoff_order",
        message: expect.any(String),
      },
    ]);

    expect(bad((c) => (c.policies.retry = { max_failures: 0 }))).toEqual([
      expect.objectContaining({ path: ["policies", "retry", "max_failures"] }),
    ]);
  });

  it("bounds message settings", () => {
    expect(bad((c) => (c.policies.messages.max_lines = 21))[0]).toMatchObject({
      path: ["policies", "messages", "max_lines"],
      code: "schema.too_big",
    });
  });
});

describe("adapter options", () => {
  afterEach(() => clearAdapterOptions());

  it("passes unknown adapters and validates registered ones", () => {
    const r = parseTeamConfig(valid());
    if (!r.ok) {
      throw new Error("invalid");
    }

    expect(validateAdapterOptions(r.config)).toEqual([]);

    registerAdapterOptions(
      "tracker",
      "linear",
      z.strictObject({ project: z.string(), team_id: z.string() }),
    );

    expect(validateAdapterOptions(r.config)).toEqual([
      {
        path: ["integrations", "tracker", "team_id"],
        code: "integrations.invalid_options",
        message: expect.any(String),
      },
    ]);
  });

  it("reports wrongly typed options at their path", () => {
    registerAdapterOptions("tracker", "linear", z.object({ project: z.number() }));
    const r = parseTeamConfig(valid());
    if (!r.ok) {
      throw new Error("invalid");
    }

    expect(validateAdapterOptions(r.config)[0]).toMatchObject({
      path: ["integrations", "tracker", "project"],
    });
  });
});

describe("JSON Schema", () => {
  it("committed team.schema.json is up to date (run `pnpm --filter @outstaff/core run schema`)", () => {
    const committed = readFileSync(
      new URL("../../../schema/team.schema.json", import.meta.url),
      "utf8",
    );

    expect(committed).toBe(`${JSON.stringify(buildTeamJsonSchema(), null, 2)}\n`);
  });

  it("describes every property", () => {
    const missing: string[] = [];
    const walk = (node: any, path: string) => {
      if (!node || typeof node !== "object") {
        return;
      }

      for (const [k, v] of Object.entries<any>(node.properties ?? {})) {
        if (!v.description) {
          missing.push(`${path}.${k}`);
        }

        walk(v, `${path}.${k}`);
      }

      if (node.items) {
        walk(node.items, `${path}[]`);
      }
    };

    walk(buildTeamJsonSchema(), "$");
    expect(missing).toEqual([]);
  });
});
