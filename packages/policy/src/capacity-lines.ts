const str = (v: unknown): string => (typeof v === "string" ? v : "");

const listOf = (v: unknown): Record<string, unknown>[] =>
  Array.isArray(v)
    ? v.filter((x): x is Record<string, unknown> => typeof x === "object" && !!x)
    : [];

/** `- ACME-21: Show the balance (milestone Checkout (7), with sam)`, one per backlog ticket that may start. */
const startableOf = (v: unknown) =>
  listOf(v)
    .map((t) => {
      const who = str(t["assignee"]) ? `, with ${str(t["assignee"])}` : ", nobody holds it";
      return `- ${str(t["ticket"])}: ${str(t["title"])} (${str(t["initiative"])}${who})`;
    })
    .join("\n");

/** `- milestone Wish lists (8): ACME-31, ACME-32`, one per initiative a human could start next. */
const candidatesOf = (v: unknown) =>
  listOf(v)
    .map((c) => {
      const tickets = Array.isArray(c["tickets"]) ? c["tickets"].map(str).join(", ") : "";
      return `- ${str(c["label"])}: ${tickets}`;
    })
    .join("\n");

/** `- milestone Wish lists (8), on ACME-31 at 2026-…: not approved`, one per recent proposal. */
const proposedOf = (v: unknown) =>
  listOf(v)
    .map(
      (p) =>
        `- ${str(p["label"])}, on ${str(p["ticket"])} at ${str(p["at"])}: ${str(p["outcome"])}`,
    )
    .join("\n");

/**
 * The lists a capacity `agent.idle` carries (decision 0032), one line each, `none` when a list is empty: the backlog
 * tickets of approved initiatives that may start, the initiatives a human could start next, and what the PM proposed
 * within `policies.backlog.repropose_days`. Empty for any other event.
 */
export function capacityVariables(data: Record<string, unknown>): Record<string, string> {
  if (data["kind"] !== "capacity") {
    return { startable: "", candidates: "", proposed: "" };
  }

  return {
    startable: startableOf(data["startable"]) || "none",
    candidates: candidatesOf(data["candidates"]) || "none",
    proposed: proposedOf(data["proposed"]) || "none",
  };
}
