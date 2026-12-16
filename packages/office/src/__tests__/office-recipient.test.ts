import { describe, expect, it } from "vitest";
import { handBackRecipient } from "#/office-recipient.js";

type Team = Parameters<typeof handBackRecipient>[0];

const team: Team = {
  humans: [
    { name: "Jordan Lee", identities: { tracker: "jordan", vcs: "jordan", chat: "U1" } },
    { name: "ada", identities: { tracker: "ada" } },
  ],
};

const asked = (id: string, name?: string) => ({ requester: { id, ...(name ? { name } : {}) } });
const on = (requester?: string) => ({ key: "ACME-1", requester });

describe("handBackRecipient", () => {
  it("names the human who asked in chat by the team file, with their handles and chat name each once", () => {
    expect(handBackRecipient(team, "assigned", asked("U1", "Jordan Lee"), on("ada"))).toEqual({
      name: "Jordan Lee",
      handles: ["jordan"],
    });
  });

  it("takes the chat's name for a human the team file does not list, and none without one", () => {
    expect(handBackRecipient(team, "assigned", asked("U9", "sam.o"), {})).toEqual({
      name: "sam.o",
      handles: [],
    });

    expect(handBackRecipient(team, "assigned", asked("U9"), {})).toBeUndefined();
  });

  it("names the ticket's requester, by their id when the team file does not list them", () => {
    expect(handBackRecipient(team, "assigned", undefined, on("ada"))).toEqual({
      name: "ada",
      handles: [],
    });

    expect(handBackRecipient(team, "unblock", undefined, on("kim"))).toEqual({
      name: "kim",
      handles: [],
    });
  });

  it("falls back to the team's fallback requester, and to nobody when the policy is off", () => {
    expect(handBackRecipient(team, "assigned", undefined, on())?.name).toBe("Jordan Lee");
    const off = { ...team, policies: { hand_back: { fallback: "none" } } } as unknown as Team;
    expect(handBackRecipient(off, "assigned", undefined, on())).toBeUndefined();
  });

  it("names nobody without a ticket, or when the team sends no hand-off notice", () => {
    expect(handBackRecipient(team, "assigned", undefined, {})).toBeUndefined();
    const quiet = { ...team, policies: { notify_handoff: false } } as unknown as Team;
    expect(handBackRecipient(quiet, "assigned", undefined, on("ada"))).toBeUndefined();
  });

  it("names nobody for a round whose hand-back tells no human", () => {
    for (const kind of ["review", "re_review", "chat", "asked", "doc_feedback", "capacity"]) {
      expect(handBackRecipient(team, kind, asked("U1"), on("ada"))).toBeUndefined();
    }
  });
});
