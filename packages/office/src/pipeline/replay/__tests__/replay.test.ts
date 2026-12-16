import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { renderReplayReport } from "#/pipeline/replay/report.js";
import { runReplay } from "#/pipeline/replay/replay.js";
import { acmeSetup, acmeTeam } from "./acme.js";
import { ACME_REPLAY } from "./fixture/index.js";

const GOLDEN = fileURLToPath(new URL("./__golden__", import.meta.url));
const FILE = join(GOLDEN, "acme-replay.md");

describe("the acme replay", () => {
  const result = runReplay(ACME_REPLAY, acmeSetup());

  it("covers about fifty events", () => {
    const rows = result.scenarios.flatMap((s) => s.rows);
    expect(rows.length).toBeGreaterThanOrEqual(45);
    expect(new Set(rows.map((r) => r.event.id)).size).toBe(rows.length);
  });

  it("matches the golden report", () => {
    const actual = renderReplayReport(result);
    if (process.env["UPDATE_GOLDEN"] === "1") {
      mkdirSync(GOLDEN, { recursive: true });
      writeFileSync(FILE, actual);
    }

    expect(existsSync(FILE), `missing golden ${FILE}; run with UPDATE_GOLDEN=1`).toBe(true);
    expect(actual).toBe(readFileSync(FILE, "utf8"));
  });

  it("with policies.feedback.from humans, the teammate's review wakes no one and nothing else changes", () => {
    const team = acmeTeam();
    const humansOnly = runReplay(
      ACME_REPLAY,
      acmeSetup({
        ...team,
        policies: { ...team.policies!, feedback: { ...team.policies!.feedback, from: "humans" } },
      }),
    );

    const decided = (r: typeof result) =>
      new Map(r.scenarios.flatMap((s) => s.rows).map((row) => [row.event.id, row.decisions]));

    const all = decided(result);
    const only = decided(humansOnly);
    const changed = [...all.keys()].filter(
      (id) => JSON.stringify(all.get(id)) !== JSON.stringify(only.get(id)),
    );

    const reviews = [
      "replay:s11-agent-review",
      "replay:s15-peer-review",
      "replay:s16-round-2",
      "replay:s16-round-3",
    ];

    expect(changed).toEqual([
      ...reviews.slice(0, 2),
      "replay:s15-peer-approves",
      ...reviews.slice(2),
    ]);

    // The teammate's review wakes no one; noor's round 3 reaches the cap and still tells the human (decision 0045).
    const below =
      "(drop: noor's review did not reach policies.review.max_rounds on a review asked of it: a peer review ends on its approval or at the cap)";

    expect(reviews.map((id) => only.get(id))).toEqual([
      ["(drop: no policy matched)"],
      [below],
      [below],
      [
        "notify ada.admin in chat, as sam (review, peer review by noor capped after 3 rounds) of ACME-150 with acme-example/shop#70",
      ],
    ]);

    // The peer's approval wakes no one, and still tells the human.
    expect(only.get("replay:s15-peer-approves")).toEqual([
      "notify ada.admin in chat, as sam (review, approved by peer noor) of ACME-150 with acme-example/shop#70",
    ]);
  });

  it("has no stale golden files", () => {
    expect(readdirSync(GOLDEN)).toEqual(["acme-replay.md"]);
  });
});
