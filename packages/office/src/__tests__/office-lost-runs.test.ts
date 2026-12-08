import { describe, expect, it } from "vitest";
import { stillTheirs } from "#/office-lost-runs.js";
import type { WorkItem } from "#/store/types.js";
import type { TicketRecord } from "#/workstate/index.js";

const item = (subject: WorkItem["subject"]) => ({ person: "sam", subject }) as WorkItem;
const store = { getSubject: async () => undefined };

describe("work blocked for lost runs is still the agent's", () => {
  const tickets: Record<string, Partial<TicketRecord>> = {
    "ACME-1": { status: "active", assignee: { id: "sam", kind: "agent" } },
    "ACME-2": { status: "review", assignee: { id: "sam", kind: "agent" } },
    "ACME-3": { status: "active", assignee: { id: "u-dana", kind: "human" } },
    "ACME-4": { status: "done", assignee: { id: "sam", kind: "agent" } },
    "ACME-5": { status: "blocked", assignee: { id: "sam", kind: "agent" } },
  };

  const check = stillTheirs(store, {
    ticket: (key) => tickets[key] as TicketRecord | undefined,
  });

  it("while its ticket is active or in review with the agent", async () => {
    const on = (ref: string) => check(item({ type: "ticket", ref }));
    expect(await on("ACME-1")).toBe(true);
    expect(await on("ACME-2")).toBe(true);
    expect(await on("ACME-3")).toBe(false);
    expect(await on("ACME-4")).toBe(false);
    expect(await on("ACME-5")).toBe(false);
  });

  it("always for work without a ticket, or on one the office does not know", async () => {
    expect(await check(item(null))).toBe(true);
    expect(await check(item({ type: "ticket", ref: "ACME-9" }))).toBe(true);
  });
});
