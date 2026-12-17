import { describe, expect, it } from "vitest";
import { deskHarness, notice, PR9 } from "./support.js";

const ON_PR = { type: "pr", ref: "acme/shop#9" };
const ci = (status: "pending" | "success") => [{ name: "ci", status }];

/**
 * The sequence of issue #762: the human was told of the ticket within the hour; a later review notice without words
 * waits for the checks on a new head while the author's round on a review is queued; the checks pass, that round hands
 * back silently; then the peer approves. Every way a notice leaves the desk says so in the log.
 */
describe("a review notice held for checks while the author's round runs, then the peer's approval", () => {
  it("tells the human of the new head, and of the approval, and records only what was sent", async () => {
    const h = deskHarness();
    h.pr({ head: "a1a1a1a1a1", checks: ci("success") });
    await h.desk.add(notice({ prs: [PR9], text: "Opened it." }), "e:opened");
    await h.pass(61_000);
    expect(h.sent).toHaveLength(1);

    // A push: the notice of the new head has no words of its own, and waits for its checks.
    h.pr({ head: "c6c6c6c6c6", checks: ci("pending") });
    await h.desk.add(notice({ prs: [PR9] }), "e:pushed");
    await h.pass(61_000);
    expect(h.logged).toContain(
      "notify: sam holds the notice to ada.admin about ACME-1: checks still running on acme/shop#9 at c6c6c6c",
    );

    h.item({ id: "w2", kind: "review_feedback", status: "queued", subject: ON_PR });
    h.pr({ head: "c6c6c6c6c6", checks: ci("success") });
    await h.desk.flush();
    h.item({ id: "w2", kind: "review_feedback", status: "done", subject: ON_PR });
    await h.pass(61_000);
    await h.desk.flush();
    expect(h.sent).toHaveLength(2);
    expect(h.bodies()[1]![0]).toMatch(/checks passed on c6c6c6c/);
    expect(h.subjects.get("handoff_notified/ACME-1")?.data).toEqual({
      human: "ada.admin",
      prs: { "acme/shop#9": "c6c6c6c6c6" },
    });

    // The peer approves at the same head: the end of its review is news, though the head is not.
    await h.desk.add(
      notice({ prs: [PR9], peer: { outcome: "approved", by: ["noor"] } }),
      "e:approved",
    );

    await h.pass(61_000);
    expect(h.sent).toHaveLength(3);
    expect(h.bodies()[2]![0]).toMatch(/Approved by noor/);
  });

  it("logs a notice the human was told of within the hour, and records nothing for it", async () => {
    const h = deskHarness();
    await h.desk.add(notice({ prs: [PR9], text: "Opened it." }), "e:opened");
    await h.pass(61_000);
    await h.desk.add(notice({ prs: [PR9], seen: { human: "ada.admin", prs: {} } }), "e:again");
    await h.pass(61_000);
    expect(h.sent).toHaveLength(1);
    expect(h.logged).toContain(
      "notify: nothing sent to ada.admin about ACME-1: told of it within the hour",
    );

    expect(h.subjects.get("handoff_notified/ACME-1")).toBeUndefined();
  });

  it("logs the held notices a reply in a chat thread takes the place of", async () => {
    const h = deskHarness();
    h.item({ id: "w2", kind: "review_feedback", status: "active", subject: ON_PR });
    await h.desk.add(notice({ prs: [PR9], text: "Fixed." }), "e:fixed");
    await h.desk.add(notice({ prs: [PR9], told: true }), "e:thread");
    expect(h.logged).toContain(
      "notify: nothing sent to ada.admin about ACME-1: told elsewhere (in a chat thread, or they asked in chat)",
    );
  });
});
