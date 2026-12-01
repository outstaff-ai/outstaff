import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AdapterRegistry, PortError } from "@outstaff/core";
import { VERBS, cliPath, createAgentEnv, createFakeOffice } from "@outstaff/agent";
import { createFakeAdapterRegistry, createFakeVcs } from "@outstaff/core/fakes";
import { envSecretSource } from "@outstaff/core";
import { describe, expect, it } from "vitest";
import { acmeTeam, fakeEnv } from "@outstaff/testing.agent";
import type { Context } from "#/types.js";
import { run } from "#/program.js";
import { IN_AGENT_NO_OFFICE } from "#/commands/verbs.js";

async function ost(args: string[], f = fakeEnv(), env: Record<string, string> = {}, stdin = "") {
  let out = "";
  let err = "";
  const ctx: Context = {
    cwd: "/",
    env,
    out: (t) => void (out += t),
    err: (t) => void (err += t),
    gitOrigin: () => undefined,
    stdin: async () => stdin,
    agentEnv: async () => f.env,
  };

  const code = await run(args, ctx);
  return { code, out, err, f };
}

describe("ost http", () => {
  it("takes the request from positional words and repeated headers", async () => {
    const f = fakeEnv();
    const sent: { url: string; headers: Headers }[] = [];
    f.env.network = {
      http: [{ name: "hub", origin: "https://hub.acme.example" }],
      fetch: (async (url: URL, init: RequestInit) => {
        sent.push({ url: String(url), headers: new Headers(init.headers) });
        return new Response("pong", { status: 200 });
      }) as unknown as typeof fetch,
    };

    const r = await ost(["http", "hub", "GET", "/ping", "--header", "X-A:1", "X-B:2"], f);

    expect(r.code).toBe(0);
    expect(r.out).toContain("-> 200");
    expect(sent[0]!.url).toBe("https://hub.acme.example/ping");
    expect(sent[0]!.headers.get("x-a")).toBe("1");
    expect(sent[0]!.headers.get("x-b")).toBe("2");
  });
});

describe("ost verbs", () => {
  it("registers one command per verb", async () => {
    const r = await ost(["--help"]);
    for (const group of ["ticket", "doc", "pr", "me", "ask", "work", "roster"]) {
      expect(r.out).toContain(group);
    }

    expect(VERBS.map((v) => cliPath(v).join(" "))).toContain("roster");
  });

  it("ticket show prints text with the link, and JSON with --json", async () => {
    const f = fakeEnv();
    const issue = await f.tracker.createIssue({ title: "Fix cart", body: "Broken" });
    const text = await ost(["ticket", "show", issue.key], f);
    expect(text.code).toBe(0);
    expect(text.out).toContain("Fix cart");
    expect(text.out).toContain(f.tracker.links.issue(issue.key));

    const json = await ost(["--json", "ticket", "show", issue.key], f);
    const parsed = JSON.parse(json.out);
    expect(parsed.links).toEqual([f.tracker.links.issue(issue.key)]);
    expect(parsed.text).toContain("Fix cart");
    expect(parsed.data.issue.key).toBe(issue.key);
  });

  it("ticket create takes --blocked-by repeated, and ticket link links and unlinks", async () => {
    const f = fakeEnv();
    for (const title of ["A", "B", "C"]) {
      await f.tracker.createIssue({ title, body: "" });
    }

    const created = await ost(
      ["ticket", "create", "--title", "D", "--blocked-by", "SHOP-1", "--blocked-by", "SHOP-2"],
      f,
    );

    expect(created.code).toBe(0);
    expect((await f.tracker.getIssue("SHOP-4")).blockedBy?.map((l) => l.key)).toEqual([
      "SHOP-1",
      "SHOP-2",
    ]);

    expect((await ost(["ticket", "link", "SHOP-3", "--blocked-by", "SHOP-4"], f)).code).toBe(0);
    expect((await f.tracker.getIssue("SHOP-3")).blockedBy?.map((l) => l.key)).toEqual(["SHOP-4"]);
    const removed = await ost(
      ["ticket", "link", "SHOP-3", "--blocked-by", "SHOP-4", "--remove"],
      f,
    );

    expect(removed.out).toContain("Removed the link: SHOP-4 blocks SHOP-3.");
    expect((await f.tracker.getIssue("SHOP-3")).blockedBy).toEqual([]);
  });

  it("ticket comment, move and assign", async () => {
    const f = fakeEnv();
    const issue = await f.tracker.createIssue({ title: "T", body: "" });
    await f.tracker.seed.member({ name: "sam", kind: "agent" });
    expect((await ost(["ticket", "comment", issue.key, "Hello there"], f)).code).toBe(0);
    expect((await f.tracker.listComments(issue.key))[0]?.body).toBe("Hello there");
    expect((await ost(["ticket", "move", issue.key, "review"], f)).code).toBe(0);
    expect((await f.tracker.getIssue(issue.key)).status.canonical).toBe("review");
    expect((await ost(["ticket", "assign", issue.key, "me"], f)).code).toBe(0);
    expect((await f.tracker.getIssue(issue.key)).assignee?.name).toBe("sam");
  });

  it("doc verbs, with options for title and body", async () => {
    const f = fakeEnv();
    const created = await ost(["doc", "create", "specs/a.md", "--title", "A", "--body", "Text"], f);
    expect(created.code).toBe(0);
    expect(created.out).toContain("https://");
    const doc = await f.knowledge.get("specs/a.md");
    const c = await f.knowledge.comment(doc.id, { body: "Q" });
    expect((await ost(["doc", "search", "text"], f)).out).toContain(f.knowledge.links.doc(doc.id));
    expect((await ost(["doc", "show", "specs/a.md"], f)).out).toContain("Q");
    expect((await ost(["doc", "reply", doc.id, c.id, "A!"], f)).code).toBe(0);
    expect((await ost(["doc", "resolve", doc.id, c.id], f)).code).toBe(0);
  });

  it("pr verbs coerce the number and take --all", async () => {
    const f = fakeEnv();
    f.env.team.repos[0]!.url = `${f.vcs.seed.repo.host}/${f.vcs.seed.repo.owner}/${f.vcs.seed.repo.name}`;
    const pr = await f.vcs.seed.pullRequest(f.vcs.seed.repo, { title: "Add cart" });
    const thread = await f.vcs.seed.thread(f.vcs.seed.repo, pr.number, {
      comments: [{ author: "sam", body: "Done" }],
    });

    expect((await ost(["pr", "status", "shop", "1"], f)).out).toContain(pr.url);
    expect((await ost(["pr", "threads", "shop", "1"], f)).out).toContain(thread);
    expect((await ost(["pr", "resolve", "shop", "1", thread], f)).code).toBe(0);
    expect((await ost(["pr", "threads", "shop", "1", "--all"], f)).out).toContain("[resolved]");
  });

  it("me, ask, work and roster", async () => {
    const f = fakeEnv();
    expect((await ost(["me"], f)).out).toContain("Sam Duarte");
    expect((await ost(["ask", "mira", "Ok?"], f)).out).toContain("Yes.");
    expect((await ost(["work", "list"], f, { OUTSTAFF_WORK_ITEM: "w1" })).out).toContain("* w1");
    expect((await ost(["roster"], f)).out).toContain("mira");
    expect(f.office.asked).toHaveLength(1);
  });

  it("exits 1 with the code on stderr, or as JSON", async () => {
    const f = fakeEnv({ tracker: false });
    const text = await ost(["ticket", "show", "SHOP-1"], f);
    expect(text).toMatchObject({ code: 1, out: "" });
    expect(text.err).toBe("error    unsupported: no tracker configured for this team\n");

    const json = await ost(["--json", "ticket", "show", "SHOP-1"], f);
    expect(json.code).toBe(1);
    expect(JSON.parse(json.out)).toEqual({
      error: { code: "unsupported", message: "no tracker configured for this team" },
    });
  });

  it("validates input", async () => {
    const r = await ost(["pr", "status", "shop", "abc"]);
    expect(r.code).toBe(1);
    expect(r.err).toMatch(/^error {4}invalid: pr\.status: number/);
    expect((await ost(["ticket", "move", "SHOP-1", "deleted"])).err).toContain("invalid");
  });

  it("says when it is not connected to an office", async () => {
    const r = await ost(["work", "list"], fakeEnv({ office: false }));
    expect(r.err).toBe("error    unavailable: not connected to an office\n");
  });

  it("points an agent's shell at the session's ost tool when it has no office", async () => {
    const env = { OUTSTAFF_OFFICE_URL: "ws://office:8080/agent" };
    const r = await ost(["ask", "mira", "Ok?"], fakeEnv({ office: false }), env);
    expect(r.code).toBe(1);
    expect(r.err).toBe(`error    unavailable: ${IN_AGENT_NO_OFFICE}\n`);
    expect(r.err).toContain("the ost tool of your session");

    const json = await ost(["--json", "roster"], fakeEnv({ office: false }), env);
    expect(JSON.parse(json.out)).toEqual({
      error: { code: "unavailable", message: IN_AGENT_NO_OFFICE },
    });
  });

  it("needs OUTSTAFF_PERSON when it builds the environment itself", async () => {
    let err = "";
    const code = await run(["me"], {
      cwd: "/",
      env: {},
      out: () => undefined,
      err: (t) => void (err += t),
      gitOrigin: () => undefined,
    });

    expect(code).toBe(1);
    expect(err).toContain("OUTSTAFF_PERSON");
  });

  it("builds its environment from the team file", async () => {
    // Same path the binary takes, with fakes instead of real adapters.
    const team = acmeTeam();
    for (const port of ["vcs", "tracker", "knowledge"] as const) {
      team.integrations[port] = { adapter: "fake" };
    }

    const env = await createAgentEnv({
      team,
      person: "sam",
      registry: createFakeAdapterRegistry(),
      secrets: envSecretSource({}, "/nonexistent"),
      office: createFakeOffice(),
    });

    const r = await ost(["me", "--json"], { ...fakeEnv(), env });
    expect(JSON.parse(r.out).data.connected).toEqual({
      tracker: true,
      knowledge: true,
      vcs: true,
      office: true,
    });

    expect(PortError).toBeTypeOf("function");
  });

  describe("git-credential", () => {
    const request = (path: string) => `protocol=https\nhost=github.com\npath=${path}\n\n`;
    const repo = (name: string) => ({ host: "github.com", owner: "acme-example", name });
    const team = (role: string) => `
version: 1
team: { name: acme, product: Acme Shop }
humans:
  - { name: Ada Admin, identities: { chat: U1 } }
catalog: { version: 0.0.0 }
repos:
  - { name: shop, url: github.com/acme-example/shop, kind: primary }
  - { name: infra, url: github.com/acme-example/infra, kind: infra }
  - { name: design-system, url: github.com/acme-example/design-system, kind: baseline }
people:
  - { handle: sam, name: Sam Duarte, role: ${role}, model: sonnet, repos: { shop: write, "kind:baseline": read } }
integrations:
  chat: { adapter: fake }
  vcs: { adapter: fake }
  runtime: { adapter: fake }
`;

    /** The real command path: team file on disk, a vcs adapter that needs a secret, secrets only as files. */
    async function helper(
      op: string,
      stdin: string,
      o: { role?: string; files?: boolean; env?: Record<string, string>; round?: string } = {},
    ) {
      const dir = mkdtempSync(join(tmpdir(), "ost-gc-"));
      if (o.round) {
        // The runner's round file, beside the team file it shares.
        writeFileSync(join(dir, "round.json"), JSON.stringify({ kind: o.round }));
      }

      mkdirSync(join(dir, "team", ".outstaff"), { recursive: true });
      writeFileSync(join(dir, "team", ".outstaff", "team.yaml"), team(o.role ?? "developer"));
      mkdirSync(join(dir, "secrets"));
      if (o.files !== false) {
        writeFileSync(join(dir, "secrets", "FAKE_APP_KEY"), "k\n");
      }

      const vcs = createFakeVcs({ host: "github.com" });
      await vcs.seed.permission(repo("shop"), "sam", "write");
      await vcs.seed.permission(repo("design-system"), "sam", "read");
      const fake = createFakeAdapterRegistry().get("vcs", "fake")!;
      const registry = new AdapterRegistry().register({
        ...fake,
        create: async ({ secrets }) => {
          secrets.require("FAKE_APP_KEY");
          // Like the GitHub adapter: write credentials go only to the person this container acts as, which it
          // learns from the OUTSTAFF_PERSON the process was given.
          return {
            ...vcs,
            async credentials(person, repo, access) {
              if (access === "write" && secrets.get("OUTSTAFF_PERSON") !== person) {
                throw new PortError(
                  "forbidden",
                  "Write credentials are only issued to an agent from its own container.",
                );
              }

              return vcs.credentials(person, repo, access);
            },
          };
        },
      });

      let out = "";
      let err = "";
      const code = await run(["git-credential", op], {
        cwd: dir,
        env: {
          OUTSTAFF_PERSON: "sam",
          OUTSTAFF_TEAM_FILE: join(dir, "team"),
          OUTSTAFF_SECRETS_DIR: join(dir, "secrets"),
          ...o.env,
        },
        out: (t) => void (out += t),
        err: (t) => void (err += t),
        gitOrigin: () => undefined,
        stdin: async () => stdin,
        registry,
      });

      return { code, out, err };
    }

    it("prints a token scoped to the granted repo for get", async () => {
      const r = await helper("get", request("acme-example/shop.git"));
      expect(r.code).toBe(0);
      expect(r.out).toContain("username=x-access-token\npassword=fake-token-sam-write\n");
    });

    // The token is never printed: a failing assertion shows true or false, not the output.
    const isPair = (out: string, access: "read" | "write") =>
      /^username=x-access-token\npassword=\S+\n/.test(out) && out.includes(`-${access}\n`);

    it("issues a write credential when OUTSTAFF_PERSON is only in the environment", async () => {
      const r = await helper("get", request("acme-example/shop.git"));
      expect(r.code).toBe(0);
      expect(isPair(r.out, "write")).toBe(true);
      expect(r.err).toBe("");
    });

    it("issues no write credential for a repo the person can only read, or where the role is readonly", async () => {
      const readGrant = await helper("get", request("acme-example/design-system.git"));
      expect(isPair(readGrant.out, "read")).toBe(true);
      expect(readGrant.out.includes("-write")).toBe(false);

      const readonlyRole = await helper("get", request("acme-example/shop.git"), {
        role: "reviewer",
      });

      expect(isPair(readonlyRole.out, "read")).toBe(true);
      expect(readonlyRole.out.includes("-write")).toBe(false);
    });

    it("refuses when OUTSTAFF_PERSON is not set", async () => {
      const r = await helper("get", request("acme-example/shop.git"), {
        env: { OUTSTAFF_PERSON: "" },
      });

      expect(r.code).toBe(1);
      expect(r.out).toBe("");
      expect(r.err).toContain("OUTSTAFF_PERSON");
    });

    it("works with none of the secret keys in the environment, only the files", async () => {
      // The env has no FAKE_APP_KEY; the file under the secrets directory is enough.
      const r = await helper("get", request("acme-example/design-system.git"), { env: {} });
      expect(r.out).toContain("password=fake-token-sam-read\n");
    });

    it("does not take secrets from the environment and says what to do", async () => {
      const r = await helper("get", request("acme-example/shop.git"), {
        files: false,
        env: { FAKE_APP_KEY: "from-env" },
      });

      expect(r.code).toBe(1);
      expect(r.out).toBe("");
      expect(r.err).toContain("secrets must be provided as files under");
      expect(r.err).toContain("env-only secrets are not visible to git's credential helper");
    });

    it("caps a write grant by the role profile", async () => {
      // reviewer is a readonly role in the stock catalog; pm is docs and follows the grant.
      const readonly = await helper("get", request("acme-example/shop.git"), { role: "reviewer" });
      expect(readonly.out).toContain("password=fake-token-sam-read\n");

      const docs = await helper("get", request("acme-example/shop.git"), { role: "pm" });
      expect(docs.out).toContain("password=fake-token-sam-write\n");
    });

    it("issues only a read credential in a peer review round, and says to comment instead", async () => {
      for (const round of ["review", "re_review"]) {
        const r = await helper("get", request("acme-example/shop.git"), { round });
        expect(r.code).toBe(0);
        expect(isPair(r.out, "read")).toBe(true);
        expect(r.err).toContain(
          "its credentials are read-only, whatever your grant: a push is refused",
        );

        expect(r.err).toContain("comment and give your verdict with ost pr review");
      }

      const work = await helper("get", request("acme-example/shop.git"), { round: "ticket" });
      expect(isPair(work.out, "write")).toBe(true);
      expect(work.err).toBe("");
    });

    it("prints nothing for a repo without a grant, and nothing for store or erase", async () => {
      expect(await helper("get", request("acme-example/infra.git"))).toMatchObject({
        code: 0,
        out: "",
      });

      for (const op of ["store", "erase"]) {
        const r = await helper(op, `${request("acme-example/shop")}password=x\n`);
        expect(r).toMatchObject({ code: 0, out: "", err: "" });
      }
    });

    it("fails when the operation is unknown", async () => {
      expect((await helper("frobnicate", "")).code).toBe(1);
    });
  });
});
