import type { PipelineEvent } from "@outstaff/policy";
import { describe, expect, it } from "vitest";
import { event, judge, t, traceOf, type World } from "./support.js";

const SAM = { kind: "agent" as const, id: "sam" };

/** The office's capacity `agent.idle`: sam went idle with nothing ready, and ACME-21 may start. */
const capacity = (data: Record<string, unknown> = {}): PipelineEvent =>
  event("agent.idle", {
    subject: { ticket: "ACME-21" },
    actor: SAM,
    data: {
      kind: "capacity",
      via: "idle",
      startable: [
        { ticket: "ACME-21", title: "Show the balance", initiative: "milestone Checkout (7)" },
      ],
      candidates: [{ key: "milestone:8", label: "milestone Wish lists (8)", tickets: ["ACME-31"] }],
      proposed: [
        {
          key: "milestone:9",
          label: "milestone Loyalty (9)",
          ticket: "ACME-41",
          at: "2026-10-05T09:00:00.000Z",
          outcome: "not approved",
        },
      ],
      ...data,
    },
  });

const world: World = {
  tickets: {
    "ACME-21": t("backlog", undefined, {
      initiative: { id: "7", title: "Checkout", status: "active" },
    }),
  },
  roles: { pm: "priya" },
};

describe("idle_capacity_to_pm", () => {
  it("wakes the PM once, on the first ticket listed, with the backlog in its instruction", () => {
    expect(judge("idle_capacity_to_pm", capacity(), world)).toEqual([
      "wake priya (capacity) on ticket ACME-21",
    ]);

    const [wake] = traceOf(capacity(), world).decisions;
    expect(wake).toMatchObject({ type: "wake", kind: "capacity", person: "priya" });
    const instruction = wake?.type === "wake" ? wake.instruction : "";
    expect(instruction).toContain("sam is idle and nothing is ready for it");
    expect(instruction).toContain(
      "- ACME-21: Show the balance (milestone Checkout (7), nobody holds it)",
    );

    expect(instruction).toContain("- milestone Wish lists (8): ACME-31");
    expect(instruction).toContain(
      "- milestone Loyalty (9), on ACME-41 at 2026-10-05T09:00:00.000Z: not approved",
    );
  });

  it("wakes the PM the same way for the board sweep, and lists none for empty lists", () => {
    const swept = capacity({ via: "sweep", startable: [], proposed: [] });
    expect(judge("idle_capacity_to_pm", swept, world)).toEqual([
      "wake priya (capacity) on ticket ACME-21",
    ]);

    const [wake] = traceOf(swept, world).decisions;
    expect(wake?.type === "wake" && wake.instruction).toContain(
      "may start now:\nnone\nInitiatives",
    );
  });

  it("wakes the PM when the PM itself is the idle agent", () => {
    const own = event("agent.idle", { ...capacity(), actor: { kind: "agent", id: "priya" } });
    expect(judge("idle_capacity_to_pm", own, world)).toEqual([
      "wake priya (capacity) on ticket ACME-21",
    ]);
  });

  it("leaves an agent's idle pull to idle_pulls_next, and the idle pull leaves capacity alone", () => {
    const pull = event("agent.idle", { subject: {}, actor: SAM, data: {} });
    expect(judge("idle_capacity_to_pm", pull, world)).toEqual({
      failed: { work_kind: ["capacity"] },
    });

    expect(judge("idle_pulls_next", capacity(), world)).toEqual({
      failed: { not: { work_kind: ["capacity"] } },
    });
  });

  it("drops it, saying why, on a team with no PM", () => {
    const [drop] = traceOf(capacity(), { tickets: world.tickets ?? {} }).decisions;
    expect(drop).toMatchObject({ type: "drop" });
  });
});
