import { describe, expect, it } from "vitest";
import { silentLogger, type TeamConfig } from "@outstaff/core";
import { questionText } from "#/pipeline/notify/text.js";
import { deskHarness, notice } from "./support.js";

const comment = (id: string, by: string, body: string, at: string) => ({
  id,
  author: { id: by, name: by, kind: "agent" as const },
  body,
  url: `https://tracker.example/ACME-1#${id}`,
  at,
});

/** sam asked the human on ACME-1, and the PM, priya, commented earlier. */
const COMMENTS = [
  comment("1", "u-priya", "Looking into it.", "2030-01-01T00:01:00Z"),
  comment(
    "2",
    "u-sam",
    "Blocked: reply 1, 2 or 3.\n1. Mock it\n2. Wait\n3. Drop it",
    "2030-01-01T00:02:00Z",
  ),
];

const LINE = "Blocked, needs you: [ACME-1](https://tracker.example/ACME-1) Add a greeting";

describe("a notice that carries an agent's question", () => {
  it("leads an escalation with the blocked agent's question, linked, then the PM's line, as one message", async () => {
    const h = deskHarness({ comments: COMMENTS });
    await h.desk.add(
      notice({
        as: "priya",
        need: "blocked",
        question: "sam",
        text: "The plan does not settle this.",
      }),
      "e:escalated",
    );

    await h.pass(31_000);
    expect(h.bodies()).toEqual([
      [
        `U0ADA: [sam's question](https://tracker.example/ACME-1#2):\nBlocked: reply 1, 2 or 3.\n1. Mock it\n2. Wait\n3. Drop it\n\nThe plan does not settle this.\n${LINE}`,
      ],
    ]);
  });

  it("sends the PM's line alone when the blocked agent's comment cannot be read", async () => {
    const h = deskHarness();
    await h.desk.add(
      notice({ as: "priya", need: "blocked", question: "sam", text: "Needs your pick." }),
      "e:escalated",
    );

    await h.pass(31_000);
    expect(h.bodies()).toEqual([[`U0ADA: Needs your pick.\n${LINE}`]]);
  });

  it("reminds with the link only, never the question again", async () => {
    const h = deskHarness({ comments: COMMENTS });
    await h.desk.add(notice({ as: "priya", need: "reminder", question: "sam" }), "e:waiting");
    await h.pass(31_000);
    expect(h.bodies()).toEqual([
      [
        "U0ADA: A reminder: [sam's question](https://tracker.example/ACME-1#2) still waits on your answer.\nStill blocked, needs you: [ACME-1](https://tracker.example/ACME-1) Add a greeting",
      ],
    ]);

    expect(h.bodies()[0]![0]).not.toContain("Mock it");
  });
});

describe("questionText", () => {
  const opts = (comments: (typeof COMMENTS)[number][]) => ({
    tracker: { listComments: async () => comments } as never,
    team: { people: [] } as unknown as TeamConfig,
    logger: silentLogger,
  });

  it("names the question without a link when the tracker gives none, and adds no line of the sender's", async () => {
    const unlinked = [{ ...COMMENTS[1]!, author: { ...COMMENTS[1]!.author, id: "sam" }, url: "" }];
    expect(
      await questionText(opts(unlinked), { need: "blocked", ticket: "ACME-1", question: "sam" }),
    ).toBe("sam's question:\nBlocked: reply 1, 2 or 3.\n1. Mock it\n2. Wait\n3. Drop it");
  });

  it("is the sender's line alone with no agent's question, and a bare reminder without the comment", async () => {
    expect(await questionText(opts(COMMENTS), { need: "blocked", text: "Needs you." })).toBe(
      "Needs you.",
    );

    expect(
      await questionText(opts([]), { need: "reminder", ticket: "ACME-1", question: "sam" }),
    ).toBe("A reminder: this still waits on your answer.");
  });
});
