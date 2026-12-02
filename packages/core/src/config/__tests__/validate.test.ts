import { describe, expect, it } from "vitest";
import {
  CONFIG_CODES,
  documentedCodes,
  parseTeamConfig,
  validateTeam,
  WARNING_CODES,
} from "#/index.js";
import type {
  AdapterInfo,
  Capability,
  RoleNeeds,
  TeamConfig,
  TeamConfigInput,
  ValidationContext,
} from "#/index.js";

const EVERY_LEVEL = { junior: "small", mid: "medium", senior: "large", principal: "huge" };

const adapter = (
  port: AdapterInfo["port"],
  name: string,
  capabilities: Capability[],
  models: AdapterInfo["models"] = port === "runtime" ? EVERY_LEVEL : undefined,
): [string, AdapterInfo] => [
  `${port}/${name}`,
  { port, name, capabilities, ...(models ? { models } : {}) },
];

const ctx = (over: Partial<ValidationContext> = {}): ValidationContext => ({
  roles: new Map<string, RoleNeeds>([
    ["developer", { needs: ["vcs.pullRequests"] }],
    ["architect", { needs: ["knowledge.docs"], optionalNeeds: ["tracker.issues"] }],
    ["a11y", { needs: [] }],
    ["reviewer", { needs: [] }],
  ]),
  adapters: new Map([
    adapter("vcs", "github", [
      "vcs.pullRequests",
      "vcs.reviewThreads",
      "vcs.reactions",
      "vcs.merge",
    ]),
    adapter("chat", "slack", ["chat.messages", "chat.agentProfile"]),
    adapter("runtime", "claude-agent-sdk", [
      "runtime.sessions",
      "runtime.usage",
      "runtime.permissions",
    ]),
    adapter("knowledge", "notion", ["knowledge.docs"]),
    adapter("tracker", "linear", ["tracker.issues"]),
  ]),
  ...over,
});

/** A team's warnings other than for peer review, which a test of another warning may trigger as well. */
const notPeerReview = (c: TeamConfig) =>
  validateTeam(c, ctx()).warnings.filter((w) => w.code !== WARNING_CODES.policyReviewNoPeer);

const config = (mutate: (c: any) => void = () => {}) => {
  const c: any = {
    version: 2,
    team: { name: "acme" },
    humans: [{ name: "Alex", identities: { vcs: "alex" } }],
    catalog: { version: "1.0.0" },
    repos: [{ name: "app", url: "github.com/acme/app", kind: "primary" }],
    people: [
      {
        handle: "ada",
        name: "Ada",
        role: "developer",
        level: "mid",
        identities: { vcs: "acme-ada[bot]", chat: "U0ADA", tracker: "ada" },
        repos: { app: "write" },
      },
      {
        handle: "marcus",
        name: "Marcus",
        role: "architect",
        level: "mid",
        identities: { vcs: "acme-marcus[bot]", chat: "U0MARCUS", tracker: "marcus" },
        repos: { app: "read" },
      },
    ],
    integrations: {
      chat: { adapter: "slack" },
      vcs: { adapter: "github" },
      runtime: { adapter: "claude-agent-sdk" },
      knowledge: { adapter: "notion" },
      tracker: { adapter: "linear" },
    },
  };

  mutate(c);
  const r = parseTeamConfig(c as TeamConfigInput);
  if (!r.ok) {
    throw new Error(JSON.stringify(r.issues));
  }

  return r.config;
};

describe("validateTeam", () => {
  it("is clean for a fully supported team", () => {
    expect(validateTeam(config(), ctx())).toEqual({ errors: [], warnings: [] });
  });

  it("errors on a level the person's runtime does not map, naming the adapter, with no fallback", () => {
    const partial = new Map([
      adapter("runtime", "claude-agent-sdk", ["runtime.permissions", "runtime.usage"], {
        mid: "medium",
      }),
    ]);

    const report = validateTeam(
      config((c) => (c.people[1].level = "senior")),
      ctx({ adapters: new Map(), adapterCapabilities: partial }),
    );

    expect(report.errors).toEqual([
      {
        path: ["people", 1, "level"],
        code: "people.runtime_level_unmapped",
        message:
          'marcus has level "senior". The runtime adapter "claude-agent-sdk" has no model for level "senior"; it maps mid. There is no fallback to another level.',
      },
    ]);
  });

  it("errors on every level of a runtime that maps none", () => {
    const bare = new Map([adapter("runtime", "claude-agent-sdk", ["runtime.permissions"], {})]);
    const report = validateTeam(config(), ctx({ adapters: new Map(), adapterCapabilities: bare }));
    expect(report.errors.map((e) => [e.path, e.message.includes("it maps no levels")])).toEqual([
      [["people", 0, "level"], true],
      [["people", 1, "level"], true],
    ]);
  });

  it("errors on a level the role does not offer; a role without levels takes any", () => {
    const roles = new Map<string, RoleNeeds>([
      ["developer", { needs: ["vcs.pullRequests"], levels: ["mid", "senior"] }],
      ["architect", { needs: ["knowledge.docs"], optionalNeeds: ["tracker.issues"] }],
    ]);

    const report = validateTeam(
      config((c) => {
        c.people[0].level = "principal";
        c.people[1].level = "junior";
      }),
      ctx({ roles }),
    );

    expect(report.errors).toEqual([
      {
        path: ["people", 0, "level"],
        code: "people.level_not_offered",
        message:
          'ada has level "principal", which role "developer" does not offer; it offers: mid, senior.',
      },
    ]);
  });

  it("errors on unknown roles only when the catalog is known", () => {
    const c = config((x) => (x.people[0].role = "wizard"));
    expect(validateTeam(c, ctx()).errors).toEqual([
      {
        path: ["people", 0, "role"],
        code: "people.unknown_role",
        message: 'Role "wizard" is not in the catalog.',
      },
    ]);

    expect(validateTeam(c, ctx({ roles: new Map() })).errors).toEqual([]);
  });

  it("errors on unknown extends entries", () => {
    const c = config((x) => (x.people[0].extends = ["a11y", "nope"]));
    expect(validateTeam(c, ctx()).errors).toEqual([
      {
        path: ["people", 0, "extends", 1],
        code: "people.unknown_extends",
        message: '"nope" is not a role in the catalog.',
      },
    ]);

    expect(validateTeam(c, ctx({ roles: new Map() })).errors).toEqual([]);
  });

  it("errors on write grants without pull request support", () => {
    const c = config(
      (x) => (x.people[0].repos = { app: "write", "kind:primary": "read", "*": "write" }),
    );

    const noPr = ctx({
      adapters: new Map([
        adapter("vcs", "github", []),
        adapter("chat", "slack", []),
        adapter("runtime", "claude-agent-sdk", ["runtime.permissions"]),
        adapter("knowledge", "notion", ["knowledge.docs"]),
        adapter("tracker", "linear", []),
      ]),
    });

    expect(validateTeam(c, noPr).errors).toEqual([
      {
        path: ["people", 0, "repos", "app"],
        code: "people.write_without_vcs",
        message: 'Grant "app: write" needs a vcs integration that provides vcs.pullRequests.',
      },
      {
        path: ["people", 0, "repos", "*"],
        code: "people.write_without_vcs",
        message: 'Grant "*: write" needs a vcs integration that provides vcs.pullRequests.',
      },
    ]);
  });

  it("errors on unknown adapters only when adapters are known", () => {
    const c = config((x) => (x.integrations.knowledge.adapter = "confluence"));
    const report = validateTeam(c, ctx());
    expect(report.errors).toEqual([
      {
        path: ["integrations", "knowledge", "adapter"],
        code: "integrations.unknown_adapter",
        message: 'No knowledge adapter named "confluence" is installed.',
      },
    ]);

    // An unknown adapter provides nothing, so the dependent need is also reported.
    expect(report.warnings.map((w) => w.code)).toEqual(["capability.missing"]);
    expect(validateTeam(c, ctx({ adapters: new Map() })).errors).toEqual([]);
  });

  it("warns when a needed capability is missing", () => {
    const c = config((x) => delete x.integrations.knowledge);
    expect(validateTeam(c, ctx()).warnings).toEqual([
      {
        path: ["people", 1, "role"],
        code: "capability.missing",
        message: 'Role "architect" needs knowledge.docs, which no configured integration provides.',
        consequence:
          "architect marcus cannot write design docs: no knowledge integration provides knowledge.docs.",
      },
    ]);
  });

  it("warns when a policies switch needs a capability the vcs adapter lacks, unless it is off", () => {
    const noReactions = ctx({
      adapters: new Map([
        adapter("vcs", "github", ["vcs.pullRequests", "vcs.reviewThreads"]),
        adapter("chat", "slack", ["chat.messages", "chat.agentProfile"]),
        adapter("runtime", "claude-agent-sdk", [
          "runtime.sessions",
          "runtime.usage",
          "runtime.permissions",
        ]),
        adapter("knowledge", "notion", ["knowledge.docs"]),
        adapter("tracker", "linear", ["tracker.issues"]),
      ]),
    });

    expect(validateTeam(config(), noReactions).warnings).toEqual([
      {
        path: ["policies", "acknowledge", "vcs"],
        code: "policies.capability_missing",
        message:
          'policies.acknowledge.vcs is true, but the vcs adapter "github" does not provide vcs.reactions.',
        consequence:
          "policies.acknowledge.vcs does nothing: the vcs adapter cannot react to pull request comments; set it to false to silence this.",
      },
    ]);

    const off = config((x) => (x.policies = { acknowledge: { vcs: false } }));
    expect(validateTeam(off, noReactions).warnings).toEqual([]);
    expect(validateTeam(config(), ctx()).warnings).toEqual([]);
  });

  it("warns when the chat profile is on and the chat adapter cannot show it, unless it is off", () => {
    const plain = ctx({
      adapters: new Map([
        adapter("vcs", "github", ["vcs.pullRequests", "vcs.reviewThreads", "vcs.reactions"]),
        adapter("chat", "slack", ["chat.messages"]),
        adapter("runtime", "claude-agent-sdk", [
          "runtime.sessions",
          "runtime.usage",
          "runtime.permissions",
        ]),
        adapter("knowledge", "notion", ["knowledge.docs"]),
        adapter("tracker", "linear", ["tracker.issues"]),
      ]),
    });

    expect(validateTeam(config(), plain).warnings).toEqual([
      expect.objectContaining({
        path: ["policies", "chat", "profile"],
        code: "policies.capability_missing",
      }),
    ]);

    const off = config((x) => (x.policies = { chat: { profile: false } }));
    expect(validateTeam(off, plain).warnings).toEqual([]);
  });

  it("leaves merge gates to the code host, and warns when the adapter cannot merge", () => {
    const withoutChecks = config((x) => (x.policies = { merge: { on_approval: true } }));
    expect(validateTeam(withoutChecks, ctx()).warnings).toEqual([]);

    const noMerge = ctx({
      adapters: new Map([
        adapter("vcs", "github", ["vcs.pullRequests", "vcs.reviewThreads", "vcs.reactions"]),
        adapter("chat", "slack", ["chat.messages", "chat.agentProfile"]),
        adapter("runtime", "claude-agent-sdk", [
          "runtime.sessions",
          "runtime.usage",
          "runtime.permissions",
        ]),
        adapter("knowledge", "notion", ["knowledge.docs"]),
        adapter("tracker", "linear", ["tracker.issues"]),
      ]),
    });

    expect(validateTeam(withoutChecks, noMerge).warnings).toEqual([
      expect.objectContaining({
        path: ["policies", "merge", "on_approval"],
        code: "policies.capability_missing",
      }),
    ]);
  });

  it("warns about missing optional capabilities", () => {
    const c = config((x) => delete x.integrations.tracker);
    expect(validateTeam(c, ctx()).warnings).toEqual([
      {
        path: ["people", 1, "role"],
        code: "capability.optional_missing",
        message:
          'Role "architect" can use tracker.issues, which no configured integration provides.',
        consequence:
          "architect marcus cannot read or update tickets: no tracker integration provides tracker.issues.",
      },
    ]);
  });

  it("counts needs of extended roles against the person", () => {
    const c = config((x) => {
      delete x.integrations.knowledge;
      x.people[0].extends = ["architect"];
    });

    expect(validateTeam(c, ctx()).warnings.map((w) => [w.path, w.code, w.consequence])).toEqual([
      [
        ["people", 0, "role"],
        "capability.missing",
        "architect ada cannot write design docs: no knowledge integration provides knowledge.docs.",
      ],
      [
        ["people", 1, "role"],
        "capability.missing",
        "architect marcus cannot write design docs: no knowledge integration provides knowledge.docs.",
      ],
    ]);
  });

  it("warns when humans is omitted", () => {
    const c = config((x) => delete x.humans);
    expect(validateTeam(c, ctx()).warnings).toEqual([
      {
        path: ["humans"],
        code: "trust.default",
        message: "humans is not set, so trust follows the default rule.",
        consequence:
          "trusted humans are repo writers and full chat-workspace members; set humans: for open-source repos or large workspaces",
      },
    ]);
  });

  it("warns about writers without a vcs identity", () => {
    const c = config((x) => delete x.people[0].identities.vcs);
    expect(validateTeam(c, ctx()).warnings).toEqual([
      {
        path: ["people", 0, "identities", "vcs"],
        code: "people.missing_vcs_identity",
        message: "ada has a write grant but no identities.vcs.",
        consequence:
          "the office won't recognise ada's pull requests and comments as the agent's own; run `ost setup ada --derive` and copy the value into team.yaml.",
      },
    ]);
  });

  it("does not warn a reader without a vcs identity, but warns a reviewer", () => {
    const c = config((x) => delete x.people[1].identities.vcs);
    expect(notPeerReview(c)).toEqual([]);

    c.people[1]!.role = "reviewer";
    expect(notPeerReview(c).map((w) => w.code)).toEqual(["people.reviewer_without_github"]);
  });

  it("does not warn about vcs for a person without GitHub access", () => {
    const c = config((x) => {
      x.people[1].repos = {};
      delete x.people[1].identities.vcs;
    });

    expect(notPeerReview(c)).toEqual([]);
  });

  it("warns per person and port about a missing chat or tracker identity", () => {
    const c = config((x) => {
      delete x.people[0].identities.chat;
      delete x.people[1].identities.tracker;
    });

    expect(validateTeam(c, ctx()).warnings).toEqual([
      {
        path: ["people", 0, "identities", "chat"],
        code: "people.missing_chat_identity",
        message: "ada has no identities.chat.",
        consequence:
          "the office won't recognise ada's chat messages; run `ost setup ada --derive` and copy the value into team.yaml.",
      },
      {
        path: ["people", 1, "identities", "tracker"],
        code: "people.missing_tracker_identity",
        message: "marcus has no identities.tracker.",
        consequence:
          "the office won't recognise marcus's tracker activity; run `ost setup marcus --derive` and copy the value into team.yaml.",
      },
    ]);
  });

  it("does not ask for a tracker identity when no tracker is configured", () => {
    const c = config((x) => {
      delete x.integrations.tracker;
      x.people.forEach((p: any) => delete p.identities.tracker);
    });

    expect(
      validateTeam(c, ctx()).warnings.filter((w) => w.code.startsWith("people.missing")),
    ).toEqual([]);
  });

  it("accepts a person without grants whose role does not review", () => {
    const c = config((x) => (x.people[1].repos = {}));
    expect(notPeerReview(c)).toEqual([]);
  });

  it("warns about a reviewer without grants", () => {
    const c = config((x) => {
      x.people[1].role = "reviewer";
      x.people[1].repos = {};
    });

    expect(notPeerReview(c)).toEqual([
      {
        path: ["people", 1, "repos"],
        code: "people.reviewer_without_github",
        message: "marcus is a reviewer but has no repo grants.",
        consequence:
          "marcus cannot review pull requests as themselves; give them a read or write grant and their own GitHub App.",
      },
    ]);
  });

  it("warns about a reviewer without an own App", () => {
    const c = config((x) => {
      x.people[1].role = "reviewer";
      delete x.people[1].identities.vcs;
    });

    expect(notPeerReview(c)).toEqual([
      {
        path: ["people", 1, "identities", "vcs"],
        code: "people.reviewer_without_github",
        message: "marcus is a reviewer but has no identities.vcs (no GitHub App of their own).",
        consequence:
          "marcus cannot review pull requests as themselves; give them a read or write grant and their own GitHub App.",
      },
    ]);
  });

  it("does not warn about a reviewer with a grant and an own App", () => {
    const c = config((x) => {
      x.people[1].role = "reviewer";
      x.people[1].identities.vcs = "acme-marcus[bot]";
    });

    expect(notPeerReview(c)).toEqual([]);
  });

  describe("peer review", () => {
    const noPeer = (c: ReturnType<typeof config>) =>
      validateTeam(c, ctx()).warnings.filter((w) => w.code === WARNING_CODES.policyReviewNoPeer);

    it("warns when nobody of the author's reviewer roles can review in a repository it writes to", () => {
      const c = config((x) => (x.people[1].repos = {}));
      expect(noPeer(c)).toEqual([
        {
          path: ["people", 0, "role"],
          code: "policies.review_no_peer",
          message:
            "Nobody can review ada's pull requests in app: policies.review.peers names developer, architect for developer, and no agent of those roles other than ada has a grant there and an identities.vcs.",
          consequence:
            "the office asks no peer to review them, and they go straight to the human review; hire a developer, give one a grant and identities.vcs, or change policies.review.peers.developer.",
        },
      ]);
    });

    it("does not warn when a reviewer role has someone with a grant and a vcs identity", () => {
      expect(noPeer(config())).toEqual([]);
    });

    it("does not warn with peer review off, or for a role with no entry", () => {
      const off = config((x) => {
        x.people[1].repos = {};
        x.policies = { review: { peers: {} } };
      });

      const other = config((x) => {
        x.people[1].repos = {};
        x.policies = { review: { peers: { architect: ["developer"] } } };
      });

      expect(noPeer(off)).toEqual([]);
      expect(noPeer(other)).toEqual([]);
    });
  });
});

describe("documentedCodes", () => {
  it("documents every error and warning code", () => {
    const all = [...Object.values(CONFIG_CODES), ...Object.values(WARNING_CODES)].toSorted();
    expect(Object.keys(documentedCodes).toSorted()).toEqual(all);
    for (const text of Object.values(documentedCodes)) {
      expect(text.length).toBeGreaterThan(0);
    }
  });

  it("runs the identity check of each configured adapter and no other", () => {
    const seen: string[] = [];
    const identityValidators = new Map([
      [
        "chat/slack",
        () => {
          seen.push("slack");
          return [
            {
              path: ["humans", 0, "identities", "chat"],
              code: WARNING_CODES.identityChatNotMemberId,
              message: "m",
              consequence: "c",
            },
          ];
        },
      ],
      ["vcs/other", () => (seen.push("other"), [])],
    ]);

    const report = validateTeam(config(), ctx({ adapters: new Map(), identityValidators }));
    expect(seen).toEqual(["slack"]);
    expect(report.warnings.map((w) => [w.path, w.code])).toContainEqual([
      ["humans", 0, "identities", "chat"],
      "identities.chat_not_member_id",
    ]);
  });
});

describe("validateTeam: design.canvas", () => {
  const designer = (runtime: Capability[]) =>
    ctx({
      roles: new Map<string, RoleNeeds>([
        ["designer", { needs: ["knowledge.docs"], optionalNeeds: ["design.canvas"] }],
      ]),
      adapters: new Map([
        adapter("runtime", "claude-agent-sdk", runtime),
        adapter("knowledge", "notion", ["knowledge.docs"]),
        adapter("vcs", "github", ["vcs.pullRequests"]),
        adapter("chat", "slack", ["chat.messages"]),
      ]),
    });

  const team = () =>
    config((c) => {
      c.people = [{ handle: "dina", name: "Dina", role: "designer", level: "mid", repos: {} }];
      delete c.integrations.tracker;
    });

  it("is quiet when the runtime provides the capability", () => {
    const { warnings } = validateTeam(team(), designer(["runtime.sessions", "design.canvas"]));
    expect(warnings.filter((w) => w.code.startsWith("capability."))).toEqual([]);
  });

  it("warns when a role declares the capability and the runtime does not provide it", () => {
    const warnings = validateTeam(team(), designer(["runtime.sessions"])).warnings.filter((w) =>
      w.code.startsWith("capability."),
    );

    expect(warnings).toEqual([
      {
        path: ["people", 0, "role"],
        code: "capability.optional_missing",
        message:
          'Role "designer" can use design.canvas, which runtime "claude-agent-sdk" of dina does not provide.',
        consequence:
          "designer dina cannot work on a Design canvas: give dina a runtime that provides design.canvas.",
      },
    ]);
  });
});

describe("validateTeam: design.canvas.read", () => {
  const reader = (runtime: Capability[]) =>
    ctx({
      roles: new Map<string, RoleNeeds>([
        ["developer", { needs: ["vcs.pullRequests"], optionalNeeds: ["design.canvas.read"] }],
      ]),
      adapters: new Map([
        adapter("runtime", "claude-agent-sdk", runtime),
        adapter("knowledge", "notion", ["knowledge.docs"]),
        adapter("vcs", "github", ["vcs.pullRequests"]),
        adapter("chat", "slack", ["chat.messages"]),
      ]),
    });

  const team = (policies?: { design: { canvas: boolean } }) =>
    config((c) => {
      c.people = [{ handle: "dev", name: "Dev", role: "developer", level: "mid", repos: {} }];
      delete c.integrations.tracker;
      if (policies) {
        c.policies = policies as never;
      }
    });

  const capabilityWarnings = (report: ReturnType<typeof validateTeam>) =>
    report.warnings.filter((w) => w.code.startsWith("capability."));

  it("is quiet when the runtime provides the capability", () => {
    expect(
      capabilityWarnings(validateTeam(team(), reader(["runtime.sessions", "design.canvas.read"]))),
    ).toEqual([]);
  });

  it("warns when the runtime does not provide it", () => {
    expect(capabilityWarnings(validateTeam(team(), reader(["runtime.sessions"])))).toEqual([
      {
        path: ["people", 0, "role"],
        code: "capability.optional_missing",
        message:
          'Role "developer" can use design.canvas.read, which runtime "claude-agent-sdk" of dev does not provide.',
        consequence:
          "developer dev cannot read the Design canvas it builds from: give dev a runtime that provides design.canvas.read.",
      },
    ]);
  });

  it("is quiet when the team switched the canvas off", () => {
    expect(
      capabilityWarnings(
        validateTeam(team({ design: { canvas: false } }), reader(["runtime.sessions"])),
      ),
    ).toEqual([]);
  });
});
