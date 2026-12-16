import type { Recipient } from "@outstaff/protocol";
import { describe, expect, it, vi } from "vitest";
import { createRecipientCheck, namesIn } from "#/runner/recipient-check.js";

const jordan: Recipient = { name: "Jordan Lee", handles: ["jlee", "jordan-lee"] };

describe("namesIn", () => {
  it("finds their name, first name and handles as whole words, whatever the case, each once as written", () => {
    expect(namesIn("It needs Jordan to merge it.", jordan)).toEqual(["Jordan"]);
    expect(namesIn("Ready for jordan lee.", jordan)).toEqual(["jordan lee"]);
    expect(namesIn("Ping @jlee, then JLEE again, and @jlee.", jordan)).toEqual(["jlee", "JLEE"]);
    expect(namesIn("Jordan's review is answered; jordan-lee approved.", jordan)).toEqual([
      "Jordan",
      "jordan-lee",
    ]);
  });

  it("does not take a longer word, another human or a link for their name", () => {
    expect(namesIn("The Jordanian office and jleeway are fine.", jordan)).toEqual([]);
    expect(namesIn("Sam Lee and Jordana reviewed it; ask Lee.", jordan)).toEqual([]);
    expect(namesIn("See https://github.example/jlee/app/pull/3 for it.", jordan)).toEqual([]);
    expect(namesIn("See [the fork](https://github.example/jordan-lee/app).", jordan)).toEqual([]);
    expect(namesIn("It is ready for you to merge.", jordan)).toEqual([]);
  });

  it("does not take a name joined to another by a dash, a dot or a slash for theirs", () => {
    expect(
      namesIn("As in [jlee/app#68](https://github.example/jlee/app/pull/68).", jordan),
    ).toEqual([]);

    expect(namesIn("acme/jlee, jordan-smith and jordan.smith reviewed it.", jordan)).toEqual([]);
    expect(namesIn("Over to Jordan. Then @jlee/Jordan's turn.", jordan)).toEqual(["Jordan"]);
  });

  it("takes a one-word name whole, with no first name of an initial", () => {
    expect(namesIn("Ask Ada, not Adam.", { name: "Ada", handles: [] })).toEqual(["Ada"]);
    expect(namesIn("J. looks at it, J. Doe merges.", { name: "J. Doe", handles: [] })).toEqual([
      "J. Doe",
    ]);
  });

  it("reads names with characters a pattern means as they are", () => {
    expect(namesIn("Thanks, a.b+c!", { name: "a.b+c", handles: [] })).toEqual(["a.b+c"]);
    expect(namesIn("Thanks, axb+c!", { name: "a.b+c", handles: [] })).toEqual([]);
  });
});

describe("createRecipientCheck", () => {
  it("refuses a message that names its recipient once, quoting the words", () => {
    const log = { info: vi.fn<(msg: string, meta: unknown) => void>() };
    const check = createRecipientCheck(jordan, "w1", log as never);
    const refusal = check.check("It needs Jordan to merge; @jlee knows.");
    expect(refusal).toContain('your message names "Jordan", "jlee", and it goes to Jordan Lee');
    expect(refusal).toContain("If those words do not mean them");
    expect(log.info).toHaveBeenCalledWith(expect.stringContaining("names its recipient"), {
      workItemId: "w1",
      words: ["Jordan", "jlee"],
    });

    expect(check.check("It needs Jordan to merge.")).toBeUndefined();
  });

  it("says one word in the singular", () => {
    const refusal = createRecipientCheck(jordan, "w1").check("It needs Jordan to merge.");
    expect(refusal).toContain('not "it needs Jordan to merge"');
    expect(refusal).toContain("If that word does not mean them");
  });

  it("takes a message written to them as you, no message, or a round without a recipient", () => {
    const check = createRecipientCheck(jordan, "w1");
    expect(check.check("It is ready for you to merge.")).toBeUndefined();
    expect(check.check(undefined)).toBeUndefined();
    expect(check.check("It needs Jordan to merge.")).toContain("names");
    expect(createRecipientCheck(undefined, "w1").check("It needs Jordan.")).toBeUndefined();
  });
});
