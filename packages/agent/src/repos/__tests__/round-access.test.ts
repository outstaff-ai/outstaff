import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type HostCli, type RepoRef } from "@outstaff/core";
import { createFakeVcs } from "@outstaff/core/fakes";
import { acmeTeam } from "@outstaff/testing.agent";
import { describe, expect, it, vi } from "vitest";
import { REVIEW_READ_ONLY, roundAccess } from "#/repos/access.js";
import { createCredentialHelper } from "#/repos/credential-helper.js";
import { createHostCliRunner } from "#/repos/host-cli.js";
import { markRounds, roundFileOf, roundKindOf } from "#/repos/round-file.js";

const host = "github.com";
const ref = (name: string): Required<RepoRef> => ({ host, owner: "acme-example", name });
const request = (name: string) => `protocol=https\nhost=${host}\npath=acme-example/${name}.git\n\n`;
const cli: HostCli = {
  command: "gh",
  env: (token) => ({ GH_TOKEN: token }),
  tool: { version: "2" },
};

/** A fake VCS where sam may write shop and read design-system. */
async function samVcs() {
  const vcs = createFakeVcs({ host });
  await vcs.seed.permission(ref("shop"), "sam", "write");
  await vcs.seed.permission(ref("design-system"), "sam", "read");
  vcs.hostCli = cli;
  return { vcs, credentials: vi.spyOn(vcs, "credentials") };
}

const OTHER_KINDS = ["ticket", "review_feedback", "merge", "rebase", "chat", undefined];

describe("credentials in a peer review round", () => {
  it("are read-only in review and re_review, whatever the grant; other kinds keep the grant", () => {
    const warned: string[] = [];
    const warn = (t: string) => warned.push(t);
    for (const kind of ["review", "re_review"]) {
      expect(roundAccess("write", "code", kind, warn)).toBe("read");
      expect(roundAccess("read", "code", kind, warn)).toBe("read");
      expect(roundAccess("write", "readonly", kind, warn)).toBe("read");
    }

    // Only a write the round took is worth a word.
    expect(warned).toEqual([REVIEW_READ_ONLY, REVIEW_READ_ONLY]);
    expect(roundAccess("write", "code", "review")).toBe("read");
    for (const kind of OTHER_KINDS) {
      expect(roundAccess("write", "code", kind, warn)).toBe("write");
      expect(roundAccess("write", "readonly", kind, warn)).toBe("read");
    }

    expect(warned).toHaveLength(2);
  });

  it("give git a read token in a review round and say why; other rounds get a write token", async () => {
    const { vcs, credentials } = await samVcs();
    const warned: string[] = [];
    const get = (round: string | undefined, name = "shop") =>
      createCredentialHelper({
        team: acmeTeam(),
        person: "sam",
        vcs,
        profile: "code",
        round,
        warn: (t) => warned.push(t),
      }).run("get", request(name));

    for (const kind of ["review", "re_review"]) {
      expect(await get(kind)).toContain("password=fake-token-sam-read\n");
      expect(credentials).toHaveBeenLastCalledWith("sam", ref("shop"), "read");
    }

    expect(warned).toEqual([REVIEW_READ_ONLY, REVIEW_READ_ONLY]);
    expect(REVIEW_READ_ONLY).toContain("comment and give your verdict with ost pr review");
    // A repository the grant only reads needs no word.
    await get("review", "design-system");
    expect(warned).toHaveLength(2);

    for (const kind of OTHER_KINDS) {
      expect(await get(kind)).toContain("password=fake-token-sam-write\n");
      expect(credentials).toHaveBeenLastCalledWith("sam", ref("shop"), "write");
    }

    expect(warned).toHaveLength(2);
  });

  it("give the code host's CLI a read token in a review round", async () => {
    const { vcs, credentials } = await samVcs();
    const errors: string[] = [];
    const run = (round: string | undefined) =>
      createHostCliRunner({
        team: acmeTeam(),
        person: "sam",
        vcs,
        profile: "code",
        round,
        env: {},
        origin: () => "https://github.com/acme-example/shop.git",
        which: () => "/opt/bin/gh",
        exec: async () => 0,
        err: (t) => errors.push(t),
      }).run(["api", "repos/acme-example/shop"], "/w/shop");

    await run("review");
    expect(credentials).toHaveBeenLastCalledWith("sam", ref("shop"), "read", "cli");
    expect(errors).toEqual([REVIEW_READ_ONLY]);
    await run("ticket");
    expect(credentials).toHaveBeenLastCalledWith("sam", ref("shop"), "write", "cli");
    expect(errors).toHaveLength(1);
  });
});

describe("round file", () => {
  it("says the kind of the running item beside the team file, and nothing once it ends", () => {
    const dir = mkdtempSync(join(tmpdir(), "ost-round-"));
    const teamFile = join(dir, "team.json");
    const env = { OUTSTAFF_TEAM_FILE: teamFile };
    // A file a stopped agent left behind is gone once the marker is made.
    writeFileSync(roundFileOf(teamFile), '{"kind":"review"}\n');
    const rounds = markRounds(teamFile);
    expect(roundKindOf(env)).toBeUndefined();

    rounds.start("review");
    expect(JSON.parse(readFileSync(join(dir, "round.json"), "utf8"))).toEqual({ kind: "review" });
    expect(roundKindOf(env)).toBe("review");
    rounds.start("ticket");
    expect(roundKindOf(env)).toBe("ticket");
    rounds.end();
    expect(existsSync(roundFileOf(teamFile))).toBe(false);
    expect(roundKindOf(env)).toBeUndefined();
  });

  it("never throws when the mark cannot be removed", () => {
    const dir = mkdtempSync(join(tmpdir(), "ost-round-"));
    const teamFile = join(dir, "team.json");
    // A directory where the file should be: removing it without recursion fails.
    mkdirSync(join(roundFileOf(teamFile), "x"), { recursive: true });
    expect(() => markRounds(teamFile).end()).not.toThrow();
    expect(existsSync(roundFileOf(teamFile))).toBe(true);
  });

  it("says nothing without a team file or with a file that names no kind", () => {
    expect(roundKindOf({})).toBeUndefined();
    const dir = mkdtempSync(join(tmpdir(), "ost-round-"));
    const teamFile = join(dir, "team.json");
    writeFileSync(roundFileOf(teamFile), '{"kind":7}\n');
    expect(roundKindOf({ OUTSTAFF_TEAM_FILE: teamFile })).toBeUndefined();
  });
});
