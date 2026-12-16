import { repoKey, type PrRef, type PrVerdict } from "@outstaff/core";
import { describe, expect, it } from "vitest";
import { REPO, teamConfig } from "#/intake/__tests__/test-support.js";
import { agentsMerge, humanWaits } from "#/workstate/human-waits.js";
import type { QuestionBook } from "#/workstate/human-waits.types.js";
import type { PrRecord, TicketRecord } from "#/workstate/types.js";
import type { HumanAsk } from "#/workstate/waiting.types.js";

const T0 = "2026-01-10T09:00:00.000Z";
const T1 = "2026-01-11T09:00:00.000Z";
const T2 = "2026-01-12T09:00:00.000Z";
const T3 = "2026-01-13T09:00:00.000Z";

const ticket = (key: string, extra: Partial<TicketRecord> = {}): TicketRecord => ({
  key,
  title: `Ticket ${key}`,
  labels: [],
  updatedAt: T3,
  ...extra,
});

const APPROVED: PrVerdict = { actor: "dana", kind: "human", state: "approved" };
const CHANGES: PrVerdict = { actor: "noor", kind: "agent", state: "changes_requested" };

const pr = (number: number, extra: Partial<PrRecord> = {}): PrRecord => ({
  ref: { repo: REPO, number },
  title: `PR ${number}`,
  url: `https://git.acme.example/acme/app/pull/${number}`,
  headRef: `feat/${number}`,
  headSha: "abc",
  baseRef: "main",
  draft: false,
  state: "open",
  mergeable: "clean",
  author: { login: "acme-sam[bot]", kind: "agent", person: "sam" },
  checks: [],
  ci: "success",
  unresolvedThreads: 0,
  updatedAt: T3,
  ...extra,
});

const noQuestions: QuestionBook = { escalatedTo: () => undefined, asksOn: () => [] };

function coreOf(
  tickets: TicketRecord[],
  prs: PrRecord[] = [],
  policies: Record<string, unknown> = {},
  workers: Record<string, string> = {},
) {
  const prSubject = (ref: PrRef) => `${repoKey(ref.repo)}#${ref.number}`;
  return {
    team: teamConfig({ policies }),
    tickets: new Map(tickets.map((t) => [t.key, t])),
    prs: new Map(prs.map((p) => [prSubject(p.ref), p])),
    workers: new Map(Object.entries(workers)),
    prSubject,
  };
}

const AGENT = { kind: "agent" as const, id: "sam" };

describe("humanWaits", () => {
  it("lists a ticket in review to review, with its open pull requests and its requester", () => {
    const core = coreOf(
      [
        ticket("ACME-1", {
          status: "review",
          statusSince: T1,
          assignee: AGENT,
          requester: "u-dana",
        }),
      ],
      [
        pr(1, { ticket: "ACME-1" }),
        pr(2, { ticket: "ACME-1", draft: true }),
        pr(3, { ticket: "ACME-1", state: "merged" }),
      ],
    );

    const [wait, ...rest] = humanWaits(core, noQuestions);
    expect(rest).toEqual([]);
    expect(wait).toMatchObject({
      waitsFor: "review",
      agent: "sam",
      humans: ["u-dana"],
      since: T1,
      prs: [{ subject: "git.acme.example/acme/app#1", title: "PR 1", approved: false }],
    });

    expect(wait!.ticket?.key).toBe("ACME-1");
  });

  it("lists it to merge once every open pull request is approved and agents do not merge", () => {
    const tickets = [ticket("ACME-1", { status: "review", statusSince: T1 })];
    const prs = [pr(1, { ticket: "ACME-1", verdicts: [APPROVED] })];
    expect(humanWaits(coreOf(tickets, prs), noQuestions)[0]).toMatchObject({
      waitsFor: "merge",
      humans: [],
      prs: [{ approved: true }],
    });

    const notAll = [...prs, pr(2, { ticket: "ACME-1" })];
    expect(humanWaits(coreOf(tickets, notAll), noQuestions)[0]?.waitsFor).toBe("review");

    const agentsDo = coreOf(tickets, prs, { merge: { on_approval: true } });
    expect(humanWaits(agentsDo, noQuestions)).toEqual([]);
  });

  it("leaves out a ticket in review whose open pull request has a request for changes standing", () => {
    const tickets = [ticket("ACME-1", { status: "review", statusSince: T1, assignee: AGENT })];
    const prs = [
      pr(1, { ticket: "ACME-1", verdicts: [APPROVED] }),
      pr(2, { ticket: "ACME-1", verdicts: [CHANGES] }),
    ];

    expect(humanWaits(coreOf(tickets, prs), noQuestions)).toEqual([]);
    expect(humanWaits(coreOf(tickets, prs.slice(0, 1)), noQuestions)).toHaveLength(1);
  });

  it("takes the agent who last worked on a ticket in review that is with a human", () => {
    const core = coreOf(
      [ticket("ACME-1", { status: "review", assignee: { kind: "human", id: "u-dana" } })],
      [],
      {},
      { "ACME-1": "sam" },
    );

    expect(humanWaits(core, noQuestions)[0]).toMatchObject({
      waitsFor: "review",
      agent: "sam",
      prs: [],
      since: T3,
    });
  });

  it("lists an agent's open pull request without a ticket, unless a draft, a human's or sent back", () => {
    const core = coreOf(
      [],
      [
        pr(5, { handed: { state: "review", at: T2 } }),
        pr(6, { verdicts: [APPROVED], handed: { state: "merge", at: T0 } }),
        pr(7, { draft: true }),
        pr(8, { author: { login: "dana", kind: "human" } }),
        pr(9, { verdicts: [APPROVED, CHANGES] }),
        pr(10, { goneAt: T1 }),
      ],
    );

    const waits = humanWaits(core, noQuestions);
    expect(waits.map((w) => [w.waitsFor, w.prs[0]?.ref.number, w.since, w.agent])).toEqual([
      ["merge", 6, T0, "sam"],
      ["review", 5, T2, "sam"],
    ]);

    expect(waits[0]!.ticket).toBeUndefined();
  });

  it("lists a blocked ticket with a human, or whose question was escalated or asked of one", () => {
    const asks: Record<string, HumanAsk[]> = {
      "ACME-3": [
        { human: "dana", agent: "sam", at: T1, url: "https://acme.example/c/1" },
        { human: "lee", agent: "noor", at: T2 },
      ],
    };

    const book: QuestionBook = {
      escalatedTo: (t) => (t === "ACME-2" ? { human: "u-dana", at: T2 } : undefined),
      asksOn: (t) => asks[t] ?? [],
    };

    const core = coreOf(
      [
        ticket("ACME-1", {
          status: "blocked",
          statusSince: T3,
          assignee: { kind: "human", id: "u-dana" },
        }),
        ticket("ACME-2", { status: "blocked", assignee: { kind: "agent", id: "pia" } }),
        ticket("ACME-3", { status: "blocked", assignee: AGENT }),
        ticket("ACME-4", { status: "blocked", assignee: AGENT }),
        ticket("ACME-5", {
          status: "blocked",
          goneAt: T0,
          assignee: { kind: "human", id: "u-dana" },
        }),
      ],
      [],
      {},
      { "ACME-1": "sam", "ACME-2": "noor" },
    );

    const waits = humanWaits(core, book);
    expect(waits.map((w) => [w.ticket?.key, w.waitsFor, w.humans, w.since, w.agent])).toEqual([
      ["ACME-3", "answer", ["dana", "lee"], T1, "sam"],
      ["ACME-2", "answer", ["u-dana"], T2, "noor"],
      ["ACME-1", "answer", ["u-dana"], T3, "sam"],
    ]);

    expect(waits[0]!.question).toBeUndefined();
    expect(waits[0]!.prs).toEqual([]);
  });

  it("links the latest ask's comment as the question", () => {
    const book: QuestionBook = {
      escalatedTo: () => undefined,
      asksOn: () => [{ human: "dana", agent: "sam", at: T1, url: "https://acme.example/c/1" }],
    };

    const core = coreOf([ticket("ACME-1", { status: "blocked", assignee: AGENT })]);
    expect(humanWaits(core, book)[0]?.question).toBe("https://acme.example/c/1");
  });
});

describe("agentsMerge", () => {
  it("is off without `on_approval`, and keeps to `merge.repos` when it names any", () => {
    const team = teamConfig();
    expect(agentsMerge(team)(pr(1))).toBe(false);

    const on = teamConfig({ policies: { merge: { on_approval: true } } });
    expect(agentsMerge(on)(pr(1))).toBe(true);

    const scoped = teamConfig({ policies: { merge: { on_approval: true, repos: ["app"] } } });
    expect(agentsMerge(scoped)(pr(1))).toBe(true);
    expect(
      agentsMerge(scoped)(pr(1, { ref: { repo: { owner: "acme", name: "other" }, number: 1 } })),
    ).toBe(false);
  });
});
