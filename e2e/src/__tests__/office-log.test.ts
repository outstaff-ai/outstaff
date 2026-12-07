import { describe, expect, it } from "vitest";
import { handBacksIn, wakesIn } from "#/office-log.ts";

const line = (verb: string, item: string, person: string, kind: string) =>
  JSON.stringify({
    level: "info",
    message: `pipeline: ${verb} work item ${item} for ${person} (${kind})`,
  });

describe("wakesIn", () => {
  it("counts a wake folded into an open item as the round it joined, not a second one", () => {
    const log = [
      line("queued", "w1", "pia", "milestone"),
      line("folded the wake into", "w1", "pia", "milestone"),
    ].join("\n");

    expect(wakesIn(log, "pia")).toEqual(["milestone"]);
  });

  it("keeps one kind per item, the one that queued it, in the order the items were queued", () => {
    const log = [
      line("queued", "w1", "sam", "assigned"),
      line("queued", "w2", "pia", "unblock"),
      line("folded the wake into", "w1", "sam", "comment"),
      line("queued", "w3", "sam", "ci_failed"),
      line("queued", "w4", "sam", "comment"),
    ].join("\n");

    expect(wakesIn(log, "sam")).toEqual(["assigned", "ci_failed", "comment"]);
    expect(wakesIn(log, "pia")).toEqual(["unblock"]);
  });

  it("counts a wake that took over a held item as the one round, in place of the held one", () => {
    const log = [
      line("queued", "w1", "sam", "asked"),
      line("queued", "w2", "sam", "assigned").replace(
        "(assigned)",
        "(assigned), taking over work item w1",
      ),
    ].join("\n");

    expect(wakesIn(log, "sam")).toEqual(["assigned"]);
  });

  it("counts a fold into an item it has not seen queued as that item's round", () => {
    expect(wakesIn(line("folded the wake into", "w9", "sam", "chat"), "sam")).toEqual(["chat"]);
  });

  it("ignores other lines and other people", () => {
    const log = [
      "queued work item w1 for sam again: 1 new feedback and 0 answers while it ran",
      line("queued", "w2", "samuel", "assigned"),
    ].join("\n");

    expect(wakesIn(log, "sam")).toEqual([]);
  });
});

describe("handBacksIn", () => {
  it("lists the items one person handed back, in order", () => {
    const back = (item: string, person: string) =>
      JSON.stringify({ level: "info", message: `handed back ${item}`, person });

    const log = [
      back("w1", "sam"),
      back("w2", "pia"),
      line("queued", "w3", "sam", "x"),
      back("w3", "sam"),
    ];

    expect(handBacksIn(log.join("\n"), "sam")).toEqual(["w1", "w3"]);
    expect(handBacksIn(log.join("\n"), "mira")).toEqual([]);
  });
});
