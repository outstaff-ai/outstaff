const str = (v: unknown): string => (typeof v === "string" ? v : "");

/** Text from the tracker on one line: a title never breaks the list it is in. */
const line = (v: unknown): string => str(v).replaceAll(/\s+/g, " ").trim();

const listOf = (v: unknown): Record<string, unknown>[] =>
  Array.isArray(v)
    ? v.filter((x): x is Record<string, unknown> => typeof x === "object" && !!x)
    : [];

const strings = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x !== "") : [];

/** `acme/shop#12 (https://…)`, each merged pull request of a ticket. */
const prsOf = (v: unknown) =>
  listOf(v)
    .map((p) => (str(p["url"]) ? `${str(p["ref"])} (${str(p["url"])})` : str(p["ref"])))
    .join(", ");

/** `- ACME-21: Show the balance (merged: acme/shop#12 (…))`, one per ticket done. */
const doneOf = (v: unknown) =>
  listOf(v)
    .map((t) => {
      const prs = prsOf(t["prs"]);
      return `- ${str(t["ticket"])}: ${line(t["title"])} (${prs ? `merged: ${prs}` : "no merged pull request"})`;
    })
    .join("\n");

/** `- ACME-22: Pay with points`, one per ticket canceled. */
const canceledOf = (v: unknown) =>
  listOf(v)
    .map((t) => `- ${str(t["ticket"])}: ${line(t["title"])}`)
    .join("\n");

/** `- ACME-30: Rate-limit search (filed from ACME-21)`, one per follow-up left in the backlog. */
const followupsOf = (v: unknown) =>
  listOf(v)
    .map((t) => {
      const from = str(t["from"]) ? ` (filed from ${str(t["from"])})` : "";
      return `- ${str(t["ticket"])}: ${line(t["title"])}${from}`;
    })
    .join("\n");

const day = (iso: unknown) => /^\d{4}-\d\d-\d\d/.exec(str(iso))?.[0];

/** `from 2026-11-02 to 2026-12-01`, or only its end when no work on it is known. */
function datesOf(data: Record<string, unknown>): string {
  const from = day(data["from"]);
  const to = day(data["to"]) ?? "now";
  return from ? `from ${from} to ${to}` : `until ${to}`;
}

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

/** `$12.40 over 31 rounds, 6.5 hours of agent time`, or that the office has none. */
function usageOf(v: unknown): string {
  const u = typeof v === "object" && v ? (v as Record<string, unknown>) : {};
  const runs = num(u["runs"]);
  if (!runs) {
    return "not known";
  }

  const cost = `$${(num(u["costUsd"]) ?? 0).toFixed(2)} over ${runs} round${runs === 1 ? "" : "s"}`;
  const hours = num(u["hours"]);
  return hours === undefined ? cost : `${cost}, ${hours.toFixed(1)} hours of agent time`;
}

/** Whom the summary is for: the trusted humans who approved the initiative, or every trusted human. */
function tellOf(v: unknown): string {
  const who = strings(v);
  return who.length > 0
    ? `mention ${who.join(" and ")} in it (who approved it, as far as the office knows): the office sends it to them in chat`
    : "mention no one: the office does not know who approved it, and sends it to every trusted human in chat";
}

/** How the PM checks the initiative is finished, and closes a milestone. */
function checkOf(data: Record<string, unknown>): string {
  const id = str(data["id"]);
  return data["kind"] === "milestone"
    ? `Check with \`ost milestone show ${id}\` that nothing in it is left, then close it (\`ost milestone status ${id} done\`).`
    : `Check with \`ost ticket show ${id}\` that it and its sub-tickets are all done or canceled.`;
}

const EMPTY = [
  "initiative",
  "initiative.check",
  "initiative.done",
  "initiative.canceled",
  "initiative.followups",
  "initiative.people",
  "initiative.dates",
  "initiative.usage",
  "initiative.tell",
] as const;

/**
 * The facts an `initiative.finished` carries (decision 0040), for the PM's summary: which initiative, how to check it,
 * its tickets done with their merged pull requests, those canceled, the follow-ups left in the backlog, who worked on
 * it, when, its cost and agent time, and whom the summary is for. A list is `none` when empty. Empty for any other
 * event.
 */
export function initiativeVariables(
  type: string,
  data: Record<string, unknown>,
): Record<string, string> {
  if (type !== "initiative.finished") {
    return Object.fromEntries(EMPTY.map((k) => [k, ""]));
  }

  const people = strings(data["people"]);
  return {
    initiative: str(data["label"]),
    "initiative.check": checkOf(data),
    "initiative.done": doneOf(data["done"]) || "none",
    "initiative.canceled": canceledOf(data["canceled"]) || "none",
    "initiative.followups": followupsOf(data["followups"]) || "none",
    "initiative.people": people.length > 0 ? people.join(", ") : "none the office knows",
    "initiative.dates": datesOf(data),
    "initiative.usage": usageOf(data["usage"]),
    "initiative.tell": tellOf(data["tell"]),
  };
}
