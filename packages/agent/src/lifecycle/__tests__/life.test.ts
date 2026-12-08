import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { beginLife, lifeFile } from "#/lifecycle/life.js";
import { readMemory } from "#/lifecycle/memory.js";
import { restartsCheck } from "#/lifecycle/restarts-check.js";
import type { LifeOptions, MemorySample } from "#/lifecycle/types.js";

const GIB = 1024 ** 3;

describe("the agent's life record", () => {
  let home: string;
  let now: Date;
  let memory: MemorySample | undefined;
  let host: string;

  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), "outstaff-life-"));
    now = new Date("2030-01-01T10:00:00.000Z");
    memory = { used: GIB, limit: 2 * GIB, oomKills: 0 };
    host = "c0ffee";
  });

  afterEach(() => rmSync(home, { recursive: true, force: true }));

  const opts = (): LifeOptions => ({
    home,
    env: { OUTSTAFF_PERSON: "sam" },
    agentVersion: "0.4.0",
    now: () => now,
    hostname: () => host,
    memory: () => memory,
  });

  const later = (ms: number) => (now = new Date(now.getTime() + ms));

  it("tells nothing on the first start, and nothing after a shutdown", () => {
    const first = beginLife(opts());
    expect(first.start).toEqual({ at: "2030-01-01T10:00:00.000Z", deployment: expect.any(String) });
    expect(first.exits).toEqual([]);
    later(60_000);
    first.end();

    const second = beginLife(opts());
    expect(second.start.lastExit).toBeUndefined();
    expect(second.start.deployment).toBe(first.start.deployment);
  });

  it("tells a start after a kill, from when the process was last seen", () => {
    const first = beginLife(opts());
    later(15_000);
    first.beat();
    later(5_000);

    const second = beginLife(opts());
    expect(second.start.lastExit).toEqual({
      at: "2030-01-01T10:00:15.000Z",
      reason: "stopped without shutting down (killed or crashed)",
      oom: false,
    });

    expect(second.exits).toEqual([second.start.lastExit]);
  });

  it("puts an unclean exit down to memory when it was near the limit, or the kernel killed for memory", () => {
    const first = beginLife(opts());
    memory = { used: 1.9 * GIB, limit: 2 * GIB, oomKills: 0 };
    first.beat();
    expect(beginLife(opts()).start.lastExit).toMatchObject({
      oom: true,
      reason: "out of memory: 1.9 GiB of its 2.0 GiB limit in use when last seen",
    });

    memory = { used: GIB, limit: undefined, oomKills: 2 };
    const third = beginLife(opts());
    memory = { used: GIB, limit: undefined, oomKills: 3 };
    third.beat();
    expect(beginLife(opts()).start.lastExit).toMatchObject({
      oom: true,
      reason: "out of memory: the kernel killed a process of the container for memory",
    });
  });

  it("is another deployment with another container, version, memory limit or environment", () => {
    const base = beginLife(opts()).start.deployment;
    host = "beef";
    expect(beginLife(opts()).start.deployment).not.toBe(base);
    host = "c0ffee";
    expect(beginLife({ ...opts(), agentVersion: "0.5.0" }).start.deployment).not.toBe(base);
    memory = { used: GIB, limit: 4 * GIB, oomKills: 0 };
    expect(beginLife(opts()).start.deployment).not.toBe(base);
    memory = { used: GIB, limit: 2 * GIB, oomKills: 0 };
    expect(beginLife({ ...opts(), env: { OUTSTAFF_PERSON: "pia" } }).start.deployment).not.toBe(
      base,
    );

    expect(beginLife(opts()).start.deployment).toBe(base);
  });

  it("remembers the unclean exits of the last week, and keeps the file whole", () => {
    beginLife(opts());
    later(8 * 24 * 60 * 60_000);
    expect(beginLife(opts()).exits).toEqual([]);
    later(1000);
    expect(beginLife(opts()).exits).toHaveLength(1);
    later(1000);
    expect(beginLife(opts()).exits).toHaveLength(2);
    expect(JSON.parse(readFileSync(lifeFile(home), "utf8"))).toMatchObject({ clean: false });
  });

  it("works on a home it cannot write", () => {
    const life = beginLife({ ...opts(), home: "/dev/null/nowhere" });
    expect(() => life.beat()).not.toThrow();
    expect(() => life.end()).not.toThrow();
  });
});

describe("the container's memory", () => {
  const files = (stat: string, events: string, max: string) => (path: string) => {
    const byName: Record<string, string> = {
      "memory.max": max,
      "memory.stat": stat,
      "memory.events": events,
    };

    const text = byName[path.split("/").at(-1) ?? ""];
    if (text === undefined) {
      throw new Error("no such file");
    }

    return text;
  };

  it("reads the cgroup's anon memory, limit and kills", () => {
    expect(
      readMemory("/cg", files("file 9\nanon 1024\n", "oom 2\noom_kill 1\n", "2048\n")),
    ).toEqual({ used: 1024, limit: 2048, oomKills: 1 });

    expect(readMemory("/cg", files("anon 5\n", "", "max\n"))).toEqual({
      used: 5,
      limit: undefined,
      oomKills: 0,
    });
  });

  it("is unknown where there is no cgroup", () => {
    expect(readMemory("/nowhere")).toBeUndefined();
  });
});

describe("the restarts check", () => {
  const now = new Date("2030-01-02T10:00:00.000Z");

  it("is ok with no unclean exit in the last day", () => {
    const old = { at: "2030-01-01T09:00:00.000Z", reason: "stopped", oom: false };
    expect(restartsCheck([old], now)).toMatchObject({ name: "Unclean restarts", status: "ok" });
  });

  it("warns with the count and the last cause, and what to do about memory", () => {
    const exits = [
      { at: "2030-01-02T08:00:00.000Z", reason: "stopped without shutting down", oom: false },
      { at: "2030-01-02T09:00:00.000Z", reason: "out of memory: the kernel killed", oom: true },
    ];

    expect(restartsCheck(exits, now)).toEqual({
      name: "Unclean restarts",
      status: "warn",
      detail:
        "The agent's process ended without shutting down 2 times in the 24 hours before this start, losing the runs it had; the last time at 2030-01-02T09:00:00.000Z: out of memory: the kernel killed.",
      fix: expect.stringMatching(/^Raise the container's memory limit/),
    });

    expect(restartsCheck(exits.slice(0, 1), now)).toMatchObject({
      detail: expect.stringContaining("once in the 24 hours"),
      fix: expect.stringMatching(/^Look at the container's logs/),
    });
  });
});
