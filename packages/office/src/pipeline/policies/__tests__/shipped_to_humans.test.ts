import type { PipelineEvent } from "@outstaff/policy";
import { describe, expect, it } from "vitest";
import { event, judge, OPTS, t, traceOf, type World } from "./support.js";

const PRIYA = { kind: "agent" as const, id: "priya" };
const SUMMARY = "Shipped: Checkout is live. Cut: instalments, for later. Follow-up: ACME-40.";

const comment = (
  body: string,
  more: Record<string, unknown> = {},
  actor: PipelineEvent["actor"] = PRIYA,
) =>
  event("ticket.commented", {
    subject: { ticket: "ACME-22" },
    actor,
    data: { body, ...more },
  });

const world: World = { tickets: { "ACME-22": t("done", "kofi") }, roles: { pm: "priya" } };

const TWO_HUMANS = {
  ...OPTS,
  humans: [
    ...OPTS.humans!,
    { name: "Grace Lead", identities: { vcs: "grace-lead", tracker: "grace.lead" } },
  ],
};

describe("shipped_to_humans", () => {
  it("sends the PM's summary to the humans it mentions, as her, with the ticket", () => {
    const e = comment(SUMMARY, { mentionedHumans: ["ada.admin"] });
    expect(judge("shipped_to_humans", e, world, TWO_HUMANS)).toEqual([
      "notify ada.admin in chat, as priya (shipped) of ACME-22",
    ]);

    // No other policy tells the humans it mentions about the same comment.
    const notices = traceOf(e, world, TWO_HUMANS).decisions.filter((d) => d.type === "notify");
    expect(notices).toHaveLength(1);
    expect(notices[0]).toMatchObject({
      type: "notify",
      need: "shipped",
      text: "Checkout is live. Cut: instalments, for later. Follow-up: ACME-40.",
    });
  });

  it("sends it to every trusted human listed when it mentions no one", () => {
    expect(judge("shipped_to_humans", comment(SUMMARY), world, TWO_HUMANS)).toEqual([
      "notify ada.admin in chat, as priya (shipped) of ACME-22",
      "notify grace.lead in chat, as priya (shipped) of ACME-22",
    ]);

    // A human with no tracker identity is told by name.
    const byName = { ...OPTS, humans: [{ name: "grace", identities: {} }] };
    expect(judge("shipped_to_humans", comment(SUMMARY), world, byName)).toEqual([
      "notify grace in chat, as priya (shipped) of ACME-22",
    ]);

    const { humans: _none, ...noHumans } = OPTS;
    for (const opts of [{ ...OPTS, humans: [] }, noHumans]) {
      expect(judge("shipped_to_humans", comment(SUMMARY), world, opts)).toEqual([
        "drop: the summary mentions no one, and the team file lists no trusted human",
      ]);
    }
  });

  it("sends nothing for another comment, another agent's, or a human's", () => {
    expect(judge("shipped_to_humans", comment("Done: closed it."), world)).toEqual({
      failed: { body_starts_with: "Shipped:" },
    });

    expect(
      judge("shipped_to_humans", comment(SUMMARY, {}, { kind: "agent", id: "sam" }), world),
    ).toEqual(["drop: sam is not the team's PM"]);

    const ada = { kind: "human", id: "ada.admin" } as const;
    expect(judge("shipped_to_humans", comment(SUMMARY, {}, ada), world)).toEqual({
      failed: { actor_kind: "agent" },
    });
  });
});
