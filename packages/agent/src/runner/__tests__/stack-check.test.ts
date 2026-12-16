import type { CanonicalStatus, Logger } from "@outstaff/core";
import { createFakeTracker, type FakeTracker } from "@outstaff/core/fakes";
import { describe, expect, it } from "vitest";
import type { Offer } from "#/office-client/index.js";
import { allChecks, createStackCheck } from "#/runner/stack-check.js";
import type { PrListResult } from "#/verbs/office.types.js";

type WorkItem = Offer["workItem"];

const offer = (kind = "assigned", extra: Partial<WorkItem> = {}): Offer => ({
  workItem: {
    id: "w1",
    kind,
    title: "Set the font",
    priority: 1,
    trigger: "human",
    subject: { type: "ticket", ref: "ACME-1" },
    ...extra,
  },
  context: { journal: [], subjects: [{ type: "ticket", ref: "ACME-1" }], links: [] },
});

type Pr = PrListResult["prs"][number];

const pr = (ticket: string, number: number, extra: Partial<Pr> = {}): Pr => ({
  ref: `acme/app#${number}`,
  number,
  title: `${ticket}: the change`,
  state: "open",
  draft: false,
  author: "sam",
  ci: "pending",
  mergeable: "clean",
  unresolvedThreads: 0,
  ticket,
  updatedAt: "2026-12-16T10:00:00.000Z",
  ...extra,
});

/** The office's pull requests, as `ost pr list` would read them, by ticket. */
const office = (prs: Pr[]) => ({
  asked: [] as unknown[],
  async prList(filter: { ticket?: string | undefined }) {
    this.asked.push(filter);
    return { prs: prs.filter((p) => p.ticket === filter.ticket), more: 0 };
  },
});

/** ACME-1, blocked by a ticket per status given: ACME-2, ACME-3, ... */
async function tracker(...blockers: CanonicalStatus[]): Promise<FakeTracker> {
  const t = createFakeTracker();
  const { key } = await t.createIssue({ title: "Set the font", body: "", status: "blocked" });
  for (const status of blockers) {
    const b = await t.createIssue({ title: "Pick the font", body: "", status });
    await t.link(b.key, key, "blocks");
  }

  return t;
}

const log = (): Logger & { infos: string[]; warns: string[] } => {
  const infos: string[] = [];
  const warns: string[] = [];
  return {
    infos,
    warns,
    debug() {},
    error() {},
    info: (m: string) => void infos.push(m),
    warn: (m: string) => void warns.push(m),
  };
};

describe("the stack check", () => {
  it("refuses a blocked hand-back once when every open blocker has a pull request open for review", async () => {
    const l = log();
    const prs = office([pr("ACME-2", 12, { url: "https://git.acme.example/pr/12" })]);
    const check = createStackCheck(offer(), await tracker("review", "done"), prs, l);
    expect(await check.check("blocked")).toBe(
      'Not handed back yet: what blocks ACME-1 is code in a pull request open for review: ACME-2\'s acme/app#12 (https://git.acme.example/pr/12). A dependency on code is a stack, not a block: start ACME-1 from the branch it builds on, open its pull request against that branch and say in the description which merges first (references/git.md, "Stacked pull requests"). If ACME-1 needs more than that code (its deploy, a decision, an answer), say what on ACME-1 and hand back blocked again. You are asked this once per round.',
    );

    expect(l.infos).toEqual([
      "a blocked hand-back was refused once: its blockers' code is open for review",
    ]);

    // Only the open blocker is asked about, and only once.
    expect(prs.asked).toEqual([
      { state: "open", ticket: "ACME-1", limit: 1 },
      { state: "open", ticket: "ACME-2", limit: 20 },
    ]);

    expect(await check.check("blocked")).toBeUndefined();
  });

  it("takes it when a blocker has no pull request, or only a draft, or nothing blocks the ticket", async () => {
    const twoOpen = await tracker("active", "review");
    const onlyOne = office([pr("ACME-2", 12)]);
    expect(await createStackCheck(offer(), twoOpen, onlyOne).check("blocked")).toBeUndefined();

    const draft = office([pr("ACME-2", 12, { draft: true })]);
    const one = await tracker("review");
    expect(await createStackCheck(offer(), one, draft).check("blocked")).toBeUndefined();

    const closed = await tracker("done");
    expect(await createStackCheck(offer(), closed, office([])).check("blocked")).toBeUndefined();
  });

  it("reads a blocker with no canonical status as open, and a ticket the tracker gives no links as blocked by nothing", async () => {
    const issue = (blockedBy?: unknown) =>
      ({ getIssue: async () => ({ key: "ACME-1", ...(blockedBy ? { blockedBy } : {}) }) }) as never;

    const prs = office([pr("ACME-2", 12)]);
    const doing = issue([{ key: "ACME-2", status: { name: "Doing" } }]);
    expect(await createStackCheck(offer(), doing, prs).check("blocked")).toMatch(
      /^Not handed back yet/,
    );

    expect(await createStackCheck(offer(), issue(), prs).check("blocked")).toBeUndefined();
  });

  it("takes it from a ticket that has a pull request of its own: it stacked already, so its block is something else", async () => {
    const both = office([pr("ACME-2", 12), pr("ACME-1", 13)]);
    expect(
      await createStackCheck(offer(), await tracker("review"), both).check("blocked"),
    ).toBeUndefined();
  });

  it("checks only a blocked hand-back of the agent's own ticket work", async () => {
    const t = await tracker("review");
    const prs = office([pr("ACME-2", 12)]);
    expect(await createStackCheck(offer(), t, prs).check("done")).toBeUndefined();
    expect(await createStackCheck(offer("unblock"), t, prs).check("blocked")).toBeUndefined();
    const onPr = { subject: { type: "pr", ref: "acme/app#1" } } as const;
    expect(await createStackCheck(offer("rebase", onPr), t, prs).check("blocked")).toBeUndefined();
    expect(await createStackCheck(offer(), undefined, prs).check("blocked")).toBeUndefined();
    expect(await createStackCheck(offer(), t, undefined).check("blocked")).toBeUndefined();
  });

  it("never stops a hand-back it cannot check", async () => {
    const l = log();
    const failing = { prList: () => Promise.reject(new Error("office away")) };
    const check = createStackCheck(offer(), await tracker("review"), failing, l);
    expect(await check.check("blocked")).toBeUndefined();
    expect(l.warns).toEqual(["could not read what the blocked ticket waits on"]);
    expect(
      await createStackCheck(offer(), await tracker("review"), failing).check("blocked"),
    ).toBeUndefined();
  });
});

describe("allChecks", () => {
  it("gives the first refusal, else none", async () => {
    const no = { check: async () => undefined };
    const yes = (r: string) => ({ check: async () => r });
    expect(await allChecks(no, yes("first"), yes("second")).check("done")).toBe("first");
    expect(await allChecks(no, no).check("done")).toBeUndefined();
  });
});
