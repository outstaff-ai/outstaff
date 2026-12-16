const str = (v: unknown): string => (typeof v === "string" ? v : "");

/** The pull requests a `ticket.unblocked` names to stack on (decision 0044); empty for a blocker that closed. */
const basesOf = (v: unknown): Record<string, unknown>[] =>
  Array.isArray(v)
    ? v.filter((x): x is Record<string, unknown> => typeof x === "object" && !!x && "branch" in x)
    : [];

/** `ACME-1's acme/shop#12 (Add the font), branch \`feat/ACME-1-font\`, https://…`. */
const baseLine = (b: Record<string, unknown>) => {
  const url = str(b["url"]) ? `, ${str(b["url"])}` : "";
  return `${str(b["ticket"])}'s ${str(b["pr"])} (${str(b["title"])}), branch \`${str(b["branch"])}\`${url}`;
};

/**
 * What released a `ticket.unblocked`, as the sentences that open its wake. Its last blocker closed: `ACME-1, which
 * blocked ACME-2, is closed, and no other ticket blocks it.` Or every blocker still open has its code in a pull request
 * open for review: those pull requests, and how to stack on them. Empty for any other event.
 */
export function unblockedOf(
  type: string,
  data: Record<string, unknown>,
  ticket: string | undefined,
): string {
  if (type !== "ticket.unblocked") {
    return "";
  }

  const key = ticket ?? "";
  const bases = basesOf(data["stack"]);
  if (bases.length === 0) {
    return `${str(data["blocker"])}, which blocked ${key}, is closed, and no other ticket blocks it.`;
  }

  return [
    `What blocks ${key} is now code in a pull request open for review, not merged yet: ${bases.map(baseLine).join("; ")}.`,
    `A dependency on code is a stack, not a block: start ${key} from the branch it builds on, open its pull request against that branch, and say in the description which pull request merges first; rebase when that one merges (\`references/git.md\`, "Stacked pull requests").`,
    `${key} stays linked as blocked until its blockers close. If ${key} needs more than that code (its deploy, a decision), say what on ${key} and hand back blocked.`,
  ].join(" ");
}
