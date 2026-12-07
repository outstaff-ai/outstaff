import type { StaticTicket } from "@outstaff/core";
import { describe, expect, it } from "vitest";
import { event, judge, SAM, t } from "./support.js";

/** sam hands back ACME-1, an item that created `created` and opened pull requests for `opened`. */
const back = (status: string, made: { created?: string[]; opened?: string[] } = {}) =>
  event("agent.handed_back", {
    subject: { ticket: "ACME-1" },
    actor: SAM,
    data: { status, kind: "assigned", ...made },
  });

type Tickets = Record<string, StaticTicket>;

const world = (tickets: Tickets, roles: Record<string, string> = {}) => ({
  tickets: { "ACME-1": t("active", "sam", { requester: "ada.admin" }), ...tickets },
  roles,
});

describe("a hand-back covers the item's other tickets awaiting review", () => {
  it("puts a sub-ticket the item created, in review, in the same act, and leaves it with the agent", () => {
    const w = world({ "ACME-2": t("review", "sam"), "ACME-3": t("backlog") });
    expect(judge("hand_back_done", back("done", { created: ["ACME-2", "ACME-3"] }), w)).toEqual([
      "act for sam: move ACME-1 to review",
    ]);

    const unassigned = world({ "ACME-2": t("review", undefined) });
    expect(judge("hand_back_done", back("done", { created: ["ACME-2"] }), unassigned)).toEqual([
      "act for sam: move ACME-1 to review, assign ACME-2 to agent sam",
    ]);
  });

  it("moves a ticket whose pull request the item opened to review, before the pull request is seen", () => {
    const w = world({ "ACME-2": t("active", "sam"), "ACME-4": t("ready", undefined) });
    const made = { created: ["ACME-2"], opened: ["ACME-2", "ACME-4"] };
    expect(judge("hand_back_done", back("done", made), w)).toEqual([
      "act for sam: move ACME-1 to review, move ACME-2 to review, move ACME-4 to review, assign ACME-4 to agent sam",
    ]);
  });

  it("leaves tickets that are not awaiting review, or handed over to anyone, the requester too", () => {
    const w = world({
      "ACME-2": t("active", "sam"),
      "ACME-3": t("review", "noor"),
      "ACME-4": t("review", "ada.admin"),
      "ACME-5": t("done", "sam"),
    });

    const made = { created: ["ACME-1", "ACME-2", "ACME-3", "ACME-4"], opened: ["ACME-5"] };
    expect(judge("hand_back_done", back("done", made), w)).toEqual([
      "act for sam: move ACME-1 to review",
    ]);
  });

  it("acts on them alone when the item's own ticket is handed over or needs no change", () => {
    const over = world({ "ACME-2": t("active", "sam") });
    over.tickets["ACME-1"] = t("active", "noor", { requester: "ada.admin" });
    expect(judge("hand_back_done", back("done", { opened: ["ACME-2"] }), over)).toEqual([
      "drop: sam handed ACME-1 over to agent noor during the work, and a hand-back does not undo a hand-over",
      "act for sam: move ACME-2 to review",
    ]);

    const done = world({ "ACME-2": t("active", "sam") });
    done.tickets["ACME-1"] = t("review", "sam", { requester: "ada.admin" });
    expect(judge("hand_back_done", back("done", { opened: ["ACME-2"] }), done)).toEqual([
      "drop: nothing to change: move: ACME-1 is already review; assign: ACME-1 is already assigned to sam",
      "act for sam: move ACME-2 to review",
    ]);
  });

  it("puts them in review on a blocked hand-back too, while the item's ticket goes to the requester or the PM", () => {
    const made = { opened: ["ACME-2"] };
    const alone = world({ "ACME-2": t("active", "sam") });
    expect(judge("hand_back_blocked", back("blocked", made), alone)).toEqual([
      "act for sam: move ACME-1 to blocked, assign ACME-1 to human ada.admin, move ACME-2 to review",
    ]);

    const pm = world({ "ACME-2": t("active", "sam") }, { pm: "priya" });
    expect(judge("hand_back_blocked_to_pm", back("blocked", made), pm)).toEqual([
      "act for sam: move ACME-1 to blocked, assign ACME-1 to agent priya, move ACME-2 to review",
      "wake priya (unblock) on ticket ACME-1",
    ]);
  });

  it("ignores lists that are not lists of keys", () => {
    const w = world({ "ACME-2": t("active", "sam") });
    expect(judge("hand_back_done", back("done", { opened: "ACME-2" as never }), w)).toEqual([
      "act for sam: move ACME-1 to review",
    ]);
  });
});
