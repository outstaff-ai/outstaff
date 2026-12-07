import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { git, must } from "./git-run.js";
import { httpBackend } from "./http-backend.js";
import type { GitHttpRequest, GitHttpResponse } from "./e2e.types.js";
import type { Mergeability, RepoBackend } from "./types.js";

/** Runs `fill` in a scratch directory that is removed afterwards. */
async function inScratch(prefix: string, fill: (work: string) => Promise<void>): Promise<void> {
  const work = mkdtempSync(join(tmpdir(), prefix));
  try {
    await fill(work);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

/** A full commit id: a revision that already names one commit, so it needs no `rev-parse`. */
const COMMIT = /^[0-9a-f]{40}$/;

/**
 * A bare repository on disk, served over smart HTTP; the stand-in's repository when it runs with git. What two commits
 * answer (conflicts, how far ahead, ancestry) never changes, so it is kept by commit pair: the driver reads every pull
 * request's mergeability many times a second, and running git for each read made the stub slower as pull requests
 * accumulated.
 */
export class BareRepo implements RepoBackend {
  readonly root: string;
  readonly owner: string;
  readonly name: string;
  readonly dir: string;
  readonly #known = new Map<string, Promise<unknown>>();

  constructor(root: string, owner: string, name: string) {
    this.root = root;
    this.owner = owner;
    this.name = name;
    this.dir = join(root, owner, `${name}.git`);
  }

  /**
   * Creates the repository with one commit of `files` on main, unless it exists. `executable` files are committed
   * with their execute bit; `tag` tags the commit.
   */
  async init(
    files: Record<string, string>,
    opts: { executable?: string[]; tag?: string } = {},
  ): Promise<void> {
    if (existsSync(this.dir)) {
      return;
    }

    mkdirSync(this.dir, { recursive: true });
    await must(["init", "--bare", "--initial-branch=main", this.dir]);
    await must(["config", "http.receivepack", "true"], this.dir);
    await inScratch("seed-", async (work) => {
      await must(["init", "--initial-branch=main", work]);
      for (const [path, text] of Object.entries(files)) {
        writeFileSync(join(work, path), text);
        if (opts.executable?.includes(path)) {
          chmodSync(join(work, path), 0o755);
        }
      }

      await must(["add", "-A"], work);
      await must(["commit", "-m", "Initial commit"], work);
      await must(["push", this.dir, "main"], work);
      if (opts.tag) {
        await must(["tag", opts.tag], work);
        await must(["push", this.dir, opts.tag], work);
      }
    });
  }

  async sha(ref: string): Promise<string | undefined> {
    const r = await git(
      ["rev-parse", "--verify", "--quiet", `refs/heads/${ref}^{commit}`],
      this.dir,
    );

    return r.code === 0 ? r.stdout.trim() : undefined;
  }

  /** The commit a branch, tag or commit id names; undefined when it names none. */
  async resolve(ref: string): Promise<string | undefined> {
    const r = await git(["rev-parse", "--verify", "--quiet", `${ref}^{commit}`], this.dir);
    return r.code === 0 ? r.stdout.trim() : undefined;
  }

  /** Whether a file is at `path` on the default branch. */
  async has(path: string): Promise<boolean> {
    return (await git(["cat-file", "-e", `main:${path}`], this.dir)).code === 0;
  }

  async branches(): Promise<Record<string, string>> {
    const out = await must(
      ["for-each-ref", "--format=%(refname:short) %(objectname)", "refs/heads"],
      this.dir,
    );

    return Object.fromEntries(
      out
        .split("\n")
        .filter(Boolean)
        .map((l) => l.split(" ") as [string, string]),
    );
  }

  /** Decided by git itself: whether `head` merges into `base` without a conflict. */
  async mergeable(base: string, head: string): Promise<Mergeability> {
    return (await this.conflicts(base, head)) ? "conflicting" : "clean";
  }

  conflicts(base: string, head: string): Promise<boolean> {
    return this.#byCommits(
      "conflicts",
      base,
      head,
      async (a, b) => (await git(["merge-tree", "--write-tree", a, b], this.dir)).code !== 0,
    );
  }

  ahead(base: string, head: string): Promise<number> {
    return this.#byCommits("ahead", base, head, async (a, b) =>
      Number(await must(["rev-list", "--count", `${a}..${b}`], this.dir)),
    );
  }

  /** The commits two revisions name, in one git call; undefined when either names none. */
  async #commits(a: string, b: string): Promise<[string, string] | undefined> {
    if (COMMIT.test(a) && COMMIT.test(b)) {
      return [a, b];
    }

    const r = await git(["rev-parse", `${a}^{commit}`, `${b}^{commit}`], this.dir);
    const [x, y] = r.stdout.trim().split("\n");
    return r.code === 0 && x && y ? [x, y] : undefined;
  }

  /** `run` on the commits `a` and `b` name, once per pair; a revision that names no commit is passed on as is. */
  async #byCommits<T>(
    op: string,
    a: string,
    b: string,
    run: (a: string, b: string) => Promise<T>,
  ): Promise<T> {
    const pair = await this.#commits(a, b);
    if (!pair) {
      return run(a, b);
    }

    const key = `${op} ${pair[0]} ${pair[1]}`;
    let known = this.#known.get(key) as Promise<T> | undefined;
    if (!known) {
      known = run(...pair);
      this.#known.set(key, known);
      known.catch(() => this.#known.delete(key));
    }

    return known;
  }

  /** Commits one file on a branch, as a person would with a clone of their own. */
  async commitFile(branch: string, path: string, text: string, message: string): Promise<void> {
    await inScratch("edit-", async (work) => {
      await must(["clone", "--branch", branch, this.dir, work]);
      writeFileSync(join(work, path), text);
      await must(["add", "-A"], work);
      await must(["commit", "-m", message], work);
      await must(["push", "origin", branch], work);
    });
  }

  isAncestor(ancestor: string, descendant: string): Promise<boolean> {
    return this.#byCommits(
      "ancestor",
      ancestor,
      descendant,
      async (a, b) => (await git(["merge-base", "--is-ancestor", a, b], this.dir)).code === 0,
    );
  }

  /** Merges `head` into `base` with a merge commit, with no checkout. Fails when they conflict. */
  async merge(base: string, head: string, message: string): Promise<string> {
    const tree = await must(["merge-tree", "--write-tree", base, head], this.dir);
    const commit = await must(
      [
        "commit-tree",
        tree.split("\n")[0]!,
        "-p",
        await must(["rev-parse", base], this.dir),
        "-p",
        await must(["rev-parse", head], this.dir),
        "-m",
        message,
      ],
      this.dir,
    );

    await must(
      ["update-ref", `refs/heads/${base.replace(/^refs\/heads\//, "")}`, commit],
      this.dir,
    );

    return commit;
  }

  /** The three-dot diff, as GitHub serves a pull request's. */
  async diff(base: string, head: string): Promise<string> {
    return `${await must(["diff", `${base}...${head}`], this.dir)}\n`;
  }

  /** One request of git's smart HTTP protocol for this repository. */
  backend(req: GitHttpRequest): Promise<GitHttpResponse> {
    return httpBackend(this.root, req);
  }
}
