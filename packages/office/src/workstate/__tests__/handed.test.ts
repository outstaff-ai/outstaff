import type { PrVerdict } from "@outstaff/core";
import { describe, expect, it } from "vitest";
import { handedOf } from "#/workstate/handed.js";

const T0 = "2026-01-10T09:00:00.000Z";
const T1 = "2026-01-11T09:00:00.000Z";
const T2 = "2026-01-12T09:00:00.000Z";

const APPROVED: PrVerdict = { actor: "dana", kind: "human", state: "approved" };
const AGENT_APPROVED: PrVerdict = { actor: "noor", kind: "agent", state: "approved" };
const CHANGES: PrVerdict = { actor: "noor", kind: "agent", state: "changes_requested" };

const open = (updatedAt: string, draft = false) => ({ state: "open" as const, draft, updatedAt });

describe("handedOf", () => {
  it("keeps the time a pull request was handed for review while later updates come in", () => {
    const first = handedOf(open(T0), {}, undefined);
    expect(first).toEqual({ state: "review", at: T0 });
    expect(handedOf(open(T1), { verdicts: [AGENT_APPROVED] }, first)).toBe(first);
  });

  it("starts again when a trusted human approves it", () => {
    const review = { state: "review" as const, at: T0 };
    const merge = handedOf(open(T1), { verdicts: [APPROVED] }, review);
    expect(merge).toEqual({ state: "merge", at: T1 });
    expect(handedOf(open(T2), { verdicts: [APPROVED] }, merge)).toBe(merge);
  });

  it("is absent for a draft, a closed pull request, or one sent back for changes", () => {
    const prev = { state: "review" as const, at: T0 };
    expect(handedOf(open(T1, true), {}, prev)).toBeUndefined();
    expect(handedOf({ ...open(T1), state: "merged" }, {}, prev)).toBeUndefined();
    expect(handedOf(open(T1), { verdicts: [APPROVED, CHANGES] }, prev)).toBeUndefined();
    expect(handedOf(open(T2), {}, undefined)).toEqual({ state: "review", at: T2 });
  });
});
