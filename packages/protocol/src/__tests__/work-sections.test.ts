import { describe, expect, it } from "vitest";
import { howLong } from "#/work-groups.js";
import { formatWorkSections, workSections } from "#/work-sections.js";
import type { WorkSummary } from "#/types.js";

const url = (key: string) => `https://tracker.acme.example/issue/${key}`;
const PR = "https://git.acme.example/acme/shop/pull/7";
const now = new Date("2030-03-01T12:00:00Z");

const work = (id: string, key: string, extra: Partial<WorkSummary> = {}): WorkSummary => ({
  id,
  title: `${key} work`,
  status: "queued",
  kind: "assigned",
  ticketKey: key,
  ticketTitle: `Task ${id}`,
  ...extra,
});

describe("work sections", () => {
  it("lists what runs, the queue in the office's order, what waits and what is blocked apart", () => {
    // In the office's order: running, the queue as it runs, then waiting and blocked.
    const items = [
      work("w1", "ACME-1", { status: "active" }),
      work("w2", "ACME-7"),
      work("w3", "ACME-3"),
      work("w4", "ACME-4", {
        status: "waiting",
        since: "2030-03-01T09:00:00Z",
        why: "Asked the architect which queue to use.",
      }),
      work("w5", "ACME-2", {
        status: "blocked",
        since: "2030-02-08T12:00:00Z",
        why: "Needs a decision on the API.",
      }),
    ];

    const sections = workSections(items, url, now);
    expect(sections.map((s) => s.heading)).toEqual(["Now", "Up next", "Waiting", "Blocked"]);
    expect(formatWorkSections(sections)).toEqual([
      "Now:",
      `- [ACME-1 Task w1](${url("ACME-1")}) (running)`,
      "Up next:",
      `1. [ACME-7 Task w2](${url("ACME-7")})`,
      `2. [ACME-3 Task w3](${url("ACME-3")})`,
      "Waiting:",
      `- [ACME-4 Task w4](${url("ACME-4")}) (waiting for 3 h: Asked the architect which queue to use.)`,
      "Blocked:",
      `- [ACME-2 Task w5](${url("ACME-2")}) (blocked for 3 weeks: Needs a decision on the API.)`,
    ]);
  });

  it("puts a group with items in several states in the section of its most current item", () => {
    const items = [
      work("w2", "ACME-5", {
        ticketTitle: "Checkout",
        kind: "review_feedback",
        pr: "shop#7",
        prNumber: 7,
        prUrl: PR,
      }),
      work("w1", "ACME-5", {
        ticketTitle: "Checkout",
        status: "blocked",
        since: "2030-03-01T11:00:00Z",
      }),
      work("w3", "ACME-6", { status: "blocked" }),
    ];

    const sections = workSections(items, url, now);
    expect(sections.map((s) => [s.heading, s.groups.map((g) => g.key)])).toEqual([
      ["Up next", ["ticket:ACME-5"]],
      ["Blocked", ["ticket:ACME-6"]],
    ]);

    expect(sections[0]!.lines).toEqual([
      `1. [ACME-5 Checkout](${url("ACME-5")}) (queued: addressing review on [PR #7](${PR}); blocked for 1 h)`,
    ]);
  });

  it("names the follow-up a blocked item is, and leaves out what it does not know", () => {
    const [blocked] = workSections([
      work("w1", "ACME-8", {
        status: "blocked",
        kind: "ci_failed",
        pr: "shop#7",
        prNumber: 7,
        prUrl: PR,
        why: "failed 3 times: no runner",
      }),
    ]);

    expect(blocked!.lines).toEqual([
      `- [ACME-8 Task w1](${PR}) (blocked, CI failed on [PR #7](${PR}): failed 3 times: no runner)`,
    ]);
  });

  it("leaves out empty sections", () => {
    expect(workSections([])).toEqual([]);
    const sections = workSections([work("w1", "ACME-1"), work("w2", "ACME-2")], url);
    expect(sections.map((s) => s.heading)).toEqual(["Up next"]);
  });
});

describe("howLong", () => {
  it("says how long in the largest unit that reads well", () => {
    const at = (ms: number) => new Date(now.getTime() - ms).toISOString();
    expect(howLong(at(20_000), now)).toBe("under a minute");
    expect(howLong(at(5 * 60_000), now)).toBe("5 min");
    expect(howLong(at(30 * 3600_000), now)).toBe("30 h");
    expect(howLong(at(4 * 86_400_000), now)).toBe("4 days");
    expect(howLong(at(22 * 86_400_000), now)).toBe("3 weeks");
    expect(howLong("not a time", now)).toBeUndefined();
  });
});
