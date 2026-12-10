import { describe, expect, it } from "vitest";
import { deskHarness, notice, PR9 } from "./support.js";

const ON_TICKET = { type: "ticket", ref: "ACME-1" };

const HAND_BACK = notice({ prs: [PR9], text: "Added the greeting. <@U0BOSS> please look." });

describe("the notice desk", () => {
  it("sends a pull request opened and the hand-back of the same round as one direct message, from the agent", async () => {
    const h = deskHarness();
    await h.desk.add(notice({ prs: [PR9] }), "e:pr");
    await h.pass(10_000);
    await h.desk.add(HAND_BACK, "e:back");
    await h.pass(25_000);
    expect(h.sent).toEqual([]);

    await h.pass(10_000);
    expect(h.sent).toMatchObject([
      { person: "sam", act: { id: "notify:e:pr:sam:ada.admin", event: "e:pr" } },
    ]);

    expect(h.bodies()).toEqual([
      [
        "U0ADA: Added the greeting. @U0BOSS please look.\nReady for your review: pull request [acme/shop#9](https://github.example/acme/shop/pull/9), for [ACME-1](https://tracker.example/ACME-1) Add a greeting",
      ],
    ]);

    expect(h.logged).toContain("notify: sam tells ada.admin in chat");
  });

  it("sends the PM's summary of a finished initiative once her round on its ticket is over", async () => {
    const h = deskHarness();
    const round = { id: "w7", kind: "initiative_done", person: "priya", subject: ON_TICKET };
    h.item({ ...round, status: "active" });
    h.rounds.add("priya/ACME-1");
    const shipped = notice({ as: "priya", need: "shipped", text: "Greetings are live." });
    await h.desk.add({ ...shipped, policy: "shipped_to_humans" }, "e:shipped");
    await h.pass(31_000);
    expect(h.sent).toEqual([]);

    // Her own round on the ticket is not more work on it: the summary is not superseded.
    h.rounds.delete("priya/ACME-1");
    await h.desk.flush();
    expect(h.sent.map((s) => s.person)).toEqual(["priya"]);
    expect(h.bodies()).toEqual([
      [
        "U0ADA: Greetings are live.\nShipped, the summary is on: [ACME-1](https://tracker.example/ACME-1) Add a greeting",
      ],
    ]);
  });

  it("holds a notice while the agent's round on the ticket runs, then sends it", async () => {
    const h = deskHarness();
    h.rounds.add("sam/ACME-1");
    await h.desk.add(notice({ prs: [PR9] }), "e:pr");
    await h.pass(60_000);
    expect(h.sent).toEqual([]);

    h.rounds.delete("sam/ACME-1");
    await h.desk.flush();
    expect(h.sent).toHaveLength(1);
  });

  it("sends a round that never ends after the longest hold", async () => {
    const h = deskHarness();
    h.rounds.add("sam/ACME-1");
    await h.desk.add(notice(), "e:pr");
    await h.pass(31 * 60_000);
    await h.desk.flush();
    expect(h.sent).toHaveLength(1);
  });

  it("lists a human's several tickets in one message, and writes to each human apart", async () => {
    const h = deskHarness();
    await h.desk.add(HAND_BACK, "e:1");
    await h.desk.add(notice({ ticket: "ACME-2", need: "blocked", text: "Needs the key." }), "e:2");
    await h.desk.add(notice({ human: "mona", ticket: "ACME-3" }), "e:3");
    await h.pass(31_000);
    expect(h.bodies()).toEqual([
      [
        [
          "U0ADA: Waiting for you:",
          "- Added the greeting. @U0BOSS please look.",
          "  Ready for your review: pull request [acme/shop#9](https://github.example/acme/shop/pull/9), for [ACME-1](https://tracker.example/ACME-1) Add a greeting",
          "- Needs the key.",
          "  Blocked, needs you: [ACME-2](https://tracker.example/ACME-2)",
        ].join("\n"),
      ],
      ["U0MONA: Ready for your review: [ACME-3](https://tracker.example/ACME-3)"],
    ]);
  });

  it("lists every ticket one hand-back gave the human, and adds the event delivered again once", async () => {
    const h = deskHarness();
    const sub = notice({ ticket: "ACME-2", prs: [{ ref: "acme/shop#11" }] });
    for (const n of [HAND_BACK, sub, HAND_BACK, sub]) {
      await h.desk.add(n, "e:back");
    }

    await h.pass(31_000);
    expect(h.bodies()).toEqual([
      [
        [
          "U0ADA: Waiting for you:",
          "- Added the greeting. @U0BOSS please look.",
          "  Ready for your review: pull request [acme/shop#9](https://github.example/acme/shop/pull/9), for [ACME-1](https://tracker.example/ACME-1) Add a greeting",
          "- Ready for your review: pull request acme/shop#11, for [ACME-2](https://tracker.example/ACME-2)",
        ].join("\n"),
      ],
    ]);
  });

  it("sends nothing to a human without a chat identity, and logs it", async () => {
    const h = deskHarness();
    await h.desk.add(notice({ human: "grace.lead" }), "e:1");
    await h.pass(31_000);
    expect(h.sent).toEqual([]);
    expect(h.logged).toContain(
      "notify: grace.lead has no chat identity (humans[].identities.chat): nothing sent",
    );
  });

  it("adds an event delivered again once, and does not tell a pull request again within the hour", async () => {
    const h = deskHarness();
    await h.desk.add(HAND_BACK, "e:back");
    await h.desk.add(HAND_BACK, "e:back");
    await h.pass(31_000);
    expect(h.sent).toHaveLength(1);
    expect(h.bodies()[0]![0]!.match(/acme\/shop#9/g)).toHaveLength(1);

    // The pull request's own event came late: it was told with the hand-back.
    await h.desk.add(notice({ prs: [PR9] }), "e:pr");
    await h.desk.add(HAND_BACK, "e:back");
    await h.pass(31_000);
    expect(h.sent).toHaveLength(1);

    // A new hand-back is news, whatever it links.
    await h.desk.add(HAND_BACK, "e:back-2");
    await h.pass(31_000);
    expect(h.sent).toHaveLength(2);
  });

  it("drops what it holds for a ticket whose human was told in the chat thread the work came from", async () => {
    const h = deskHarness();
    await h.desk.add(notice({ prs: [PR9] }), "e:pr");
    await h.desk.add(notice({ ticket: "ACME-2" }), "e:other");
    await h.desk.add(notice({ prs: [PR9], told: true }), "e:back");
    await h.desk.add(notice({ prs: [PR9] }), "e:pr-late");
    await h.pass(31_000);
    expect(h.bodies()).toEqual([
      ["U0ADA: Ready for your review: [ACME-2](https://tracker.example/ACME-2)"],
    ]);
  });

  it("posts a notice about a ticket tied to a chat thread with the human as a reply there, not a direct message", async () => {
    const h = deskHarness();
    h.item({ id: "chat-1", kind: "chat", with: "U0ADA" });
    h.item({ id: "w-1", kind: "assigned", parentId: "chat-1", on: { ticket: "ACME-1" } });
    // Another ticket filed from a thread with someone else goes in the direct message.
    h.item({ id: "chat-2", kind: "chat", with: "U0MONA" });
    h.item({ id: "w-2", kind: "assigned", parentId: "chat-2", on: { ticket: "ACME-2" } });
    // A thread that only mentioned a ticket ties nothing.
    h.item({
      id: "chat-3",
      kind: "chat",
      with: "U0ADA",
      on: { ticket: "ACME-3", role: "mentioned" },
    });

    // A later round with a new head on ACME-1, and notices on the other two.
    await h.desk.add(HAND_BACK, "e:rebase");
    await h.desk.add(notice({ ticket: "ACME-2" }), "e:2");
    await h.desk.add(notice({ ticket: "ACME-3" }), "e:3");
    await h.pass(31_000);
    expect(h.sent.map((s) => s.act.ops)).toEqual([
      [
        {
          op: "chat_reply",
          channel: "D-sam",
          thread: "chat-1",
          body: "Added the greeting. @U0BOSS please look.\nReady for your review: pull request [acme/shop#9](https://github.example/acme/shop/pull/9), for [ACME-1](https://tracker.example/ACME-1) Add a greeting",
        },
      ],
      [
        {
          op: "chat_dm",
          to: "U0ADA",
          body: [
            "Waiting for you:",
            "- Ready for your review: [ACME-2](https://tracker.example/ACME-2)",
            "- Ready for your review: [ACME-3](https://tracker.example/ACME-3)",
          ].join("\n"),
        },
      ],
    ]);

    expect(h.sent[0]?.act.id).toBe("notify:e:rebase:sam:ada.admin:D-sam:chat-1");
    expect(h.logged).toContain("notify: sam tells ada.admin in chat (thread D-sam:chat-1)");
  });

  it("posts nothing in the thread for a round that reported its own result there", async () => {
    const h = deskHarness();
    h.item({ id: "chat-1", kind: "chat", with: "U0ADA" });
    h.item({ id: "w-1", kind: "assigned", parentId: "chat-1", on: { ticket: "ACME-1" } });
    await h.desk.add(notice({ prs: [PR9] }), "e:pr");
    await h.desk.add(notice({ prs: [PR9], told: true }), "e:back");
    await h.pass(31_000);
    expect(h.sent).toEqual([]);
  });

  it("remembers what each notice about a ticket put in front of its human: once sent, or at once when told", async () => {
    const h = deskHarness();
    const seen = { human: "ada.admin", prs: { "acme/shop#9": "a1" } };
    await h.desk.add(notice({ prs: [PR9], seen }), "e:back");
    await h.desk.add(notice({ ticket: "ACME-2", told: true, seen: { ...seen, prs: {} } }), "e:2");
    await h.desk.add(notice({ ticket: undefined, seen }), "e:no-ticket");
    expect(h.subjects.get("handoff_notified/ACME-1")).toBeUndefined();
    expect(h.subjects.get("handoff_notified/ACME-2")?.data).toEqual({ ...seen, prs: {} });

    await h.pass(31_000);
    expect(h.subjects.get("handoff_notified/ACME-1")?.data).toEqual(seen);
    expect(h.subjects.get("handoff_notified/ACME-2")?.data).toEqual({ ...seen, prs: {} });
    expect([...h.subjects.keys()].filter((k) => k.startsWith("handoff_notified/"))).toHaveLength(2);
  });

  it("says what is needed from the agent's latest comment when a ticket is given to a human with no hand-back", async () => {
    const author = (id: string) => ({ id, name: id, kind: "agent" as const });
    const comment = (id: string, by: string, body: string, at: string) => ({
      id,
      author: author(by),
      body,
      url: "",
      at,
    });

    const h = deskHarness({
      comments: [
        comment("2", "u-priya", "Needs a human: the staging key.", "2030-01-01T00:02:00Z"),
        comment("1", "u-priya", "Looking into it.", "2030-01-01T00:01:00Z"),
        comment("3", "u-sam", "Blocked.", "2030-01-01T00:03:00Z"),
      ],
    });

    await h.desk.add(notice({ as: "priya", need: "blocked" }), "e:assigned");
    await h.pass(31_000);
    expect(h.bodies()).toEqual([
      [
        "U0ADA: Needs a human: the staging key.\nBlocked, needs you: [ACME-1](https://tracker.example/ACME-1) Add a greeting",
      ],
    ]);
  });

  it("sends the line alone when the tracker cannot be read, and logs it", async () => {
    const h = deskHarness();
    await h.desk.add(notice({ as: "priya", need: "blocked" }), "e:assigned");
    await h.pass(31_000);
    expect(h.bodies()).toEqual([
      ["U0ADA: Blocked, needs you: [ACME-1](https://tracker.example/ACME-1) Add a greeting"],
    ]);

    expect(h.logged).toContain("notify: could not read the ticket's comments");
  });

  it("keeps a notice its agent could not be handed, for the next flush", async () => {
    const h = deskHarness({ failSend: 1 });
    await h.desk.add(HAND_BACK, "e:back");
    await h.pass(31_000);
    expect(h.sent).toEqual([]);
    expect(h.logged).toContain("notify: could not hand a notice to its agent");

    await h.desk.flush();
    expect(h.sent).toHaveLength(1);
  });

  it("cancels its timers when the office stops; what it holds goes after the next start", async () => {
    const h = deskHarness();
    await h.desk.add(HAND_BACK, "e:back");
    h.desk.stop();
    await h.pass(31_000);
    expect(h.sent).toEqual([]);

    await h.desk.flush();
    expect(h.sent).toHaveLength(1);
  });
});
