import { createTicketLinker, parseRepoUrl, type RepoRef, type Vcs } from "@outstaff/core";
import type { NoticeItem, NoticeLinker, NoticeLinkerOptions } from "./notify.types.js";

/** A repository of the team: its name in the team file, and where it is. */
interface TeamRepo {
  name: string;
  ref: Required<RepoRef>;
}

/** What a stretch of text is linked with: the team's repositories, the one a bare `#n` is in, and the host's links. */
interface RefLinking {
  repos: TeamRepo[];
  here: TeamRepo | undefined;
  pr: Vcs["links"]["pr"];
}

const FENCE = /^ {0,3}(`{3,}|~{3,})/;

/** In order of precedence: inline code, Markdown link or image, autolink, URL, then `[owner/]repo#n` or `#n`. */
const SPANS = new RegExp(
  [
    "(`+)[^]*?\\1(?!`)",
    String.raw`!?\[[^\]\n]*\]\([^)\s]*(?:\s+"[^"]*")?\)`,
    String.raw`<[^\s>]+>`,
    String.raw`https?://[^\s<>)\]]+`,
    String.raw`(?<![\w/#@&.-])(?<path>[\w.-]+(?:/[\w.-]+)*)?#(?<n>\d+)(?![\w-])`,
  ].join("|"),
  "g",
);

/**
 * Links what the agent wrote bare: the tracker's ticket keys (`createTicketLinker`), and pull requests of the team's
 * repositories as `owner/repo#n` or `repo#n`, or `#n` when the item is about one repository: its pull requests are all
 * in it, or it has none and the team works in one. Code, links and URLs are left as they are, and so is a reference
 * the office cannot resolve.
 */
export function createNoticeLinker(opts: NoticeLinkerOptions): NoticeLinker {
  const tickets = createTicketLinker(opts.team, opts.tracker);
  const pr = opts.vcs?.links?.pr;
  const repos = pr
    ? (opts.team.repos ?? []).map((r) => ({ name: r.name, ref: parseRepoUrl(r.url) }))
    : [];

  return (text, item) => {
    const linked = tickets.format(text, "chat");
    if (!pr || repos.length === 0) {
      return linked;
    }

    const l: RefLinking = { repos, here: hereOf(repos, item), pr };
    return outsideFences(linked, (prose) => prose.replace(SPANS, (...args) => linkRef(l, args)));
  };
}

const fullName = (r: TeamRepo) => `${r.ref.owner}/${r.ref.name}`.toLowerCase();

/** The one repository the item is about: its pull requests', or the team's only one when it has none. */
function hereOf(repos: TeamRepo[], item: Pick<NoticeItem, "prs">): TeamRepo | undefined {
  const names = new Set(item.prs.map((p) => p.ref.slice(0, p.ref.lastIndexOf("#")).toLowerCase()));
  if (names.size === 0) {
    return repos.length === 1 ? repos[0] : undefined;
  }

  const [only] = names;
  return names.size === 1 ? repos.find((r) => fullName(r) === only) : undefined;
}

/** The repository a reference names: `owner/repo`, a repository name only one of the team's has, or none for `#n`. */
function repoOf(l: RefLinking, path: string | undefined): TeamRepo | undefined {
  if (path === undefined) {
    return l.here;
  }

  const p = path.toLowerCase();
  const found = p.includes("/")
    ? l.repos.filter((r) => fullName(r) === p)
    : l.repos.filter((r) => r.ref.name.toLowerCase() === p || r.name.toLowerCase() === p);

  return found.length === 1 ? found[0] : undefined;
}

/** A span of `SPANS`: a reference it can resolve, linked; anything else as it was. */
function linkRef(l: RefLinking, args: unknown[]): string {
  const whole = args[0] as string;
  const { path, n } = args.at(-1) as { path?: string; n?: string };
  const repo = n === undefined ? undefined : repoOf(l, path);
  return repo ? `[${whole}](${l.pr(repo.ref, Number(n))})` : whole;
}

/** The fence open after a line: one it opens, or the one still open unless the line closes it. */
function fenceAfter(open: string | undefined, mark: string | undefined): string | undefined {
  if (open === undefined) {
    return mark;
  }

  const closes = mark !== undefined && mark[0] === open[0] && mark.length >= open.length;
  return closes ? undefined : open;
}

/** Fenced code blocks pass through untouched; the text between them goes through `fn`. */
function outsideFences(text: string, fn: (prose: string) => string): string {
  const out: string[] = [];
  const prose: string[] = [];
  let open: string | undefined;
  const flush = () => (prose.length > 0 ? [fn(prose.splice(0).join("\n"))] : []);
  for (const line of text.split("\n")) {
    const mark = FENCE.exec(line)?.[1];
    if (open === undefined && mark === undefined) {
      prose.push(line);
      continue;
    }

    out.push(...flush(), line);
    open = fenceAfter(open, mark);
  }

  return [...out, ...flush()].join("\n");
}
