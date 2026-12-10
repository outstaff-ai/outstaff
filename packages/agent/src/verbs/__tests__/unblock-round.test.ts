import { PortError } from "@outstaff/core";
import { fakeEnv } from "@outstaff/testing.agent";
import { describe, expect, it } from "vitest";
import { findVerb, runVerb } from "#/verbs/index.js";
import type { Round } from "#/verbs/types.js";

const UNBLOCK: Round = { kind: "unblock", trigger: "agent" };

/** priya, in a round of the given kind, on ACME-1, with ada (a human) and sam (a teammate) on the tracker. */
async function inRound(round: Round) {
  const f = fakeEnv();
  await f.tracker!.seed.member({ name: "Ada Admin", username: "ada.admin" });
  await f.tracker!.seed.member({ name: "Sam Duarte", username: "sam.duarte" });
  const { key } = await f.tracker!.createIssue({
    title: "Pick a tone",
    body: "",
    status: "blocked",
  });

  const env = { ...f.env, person: "priya", round };
  const run = (verb: string, input: Record<string, unknown>) =>
    runVerb(findVerb(verb)!, env, { key, ...input }, {});

  return { ...f, key, run };
}

async function refusal(p: Promise<unknown>): Promise<PortError> {
  const e = await p.then(
    () => undefined,
    (err: unknown) => err,
  );

  expect(e).toBeInstanceOf(PortError);
  return e as PortError;
}

describe("an unblock round asks no human itself", () => {
  it("refuses to give the ticket to a human, and says to hand back blocked instead", async () => {
    const f = await inRound(UNBLOCK);
    const e = await refusal(f.run("ticket.assign", { to: "ada.admin" }));
    expect(e.code).toBe("forbidden");
    expect(e.message).toContain("does not give a ticket to a human");
    expect(e.message).toContain("ost handback blocked --message");
    expect((await f.tracker!.getIssue(f.key)).assignee).toBeUndefined();
  });

  it("gives the ticket back to a teammate", async () => {
    const f = await inRound(UNBLOCK);
    await f.run("ticket.assign", { to: "sam.duarte" });
    expect((await f.tracker!.getIssue(f.key)).assignee?.username).toBe("sam.duarte");
  });

  it("refuses a comment that mentions a human, by their tracker or code-host name", async () => {
    const f = await inRound(UNBLOCK);
    for (const body of ["@ada.admin please pick 1, 2 or 3.", "Over to @ada-admin."]) {
      const e = await refusal(f.run("ticket.comment", { body }));
      expect(e.code).toBe("forbidden");
      expect(e.message).toContain("comments do not address a human");
    }

    expect(await f.tracker!.listComments(f.key)).toEqual([]);
  });

  it("comments for the team, naming a human without @ or in code", async () => {
    const f = await inRound(UNBLOCK);
    await f.run("ticket.comment", { body: "Decision: the dashboard side only, as Ada approved." });
    await f.run("ticket.comment", { body: "See `@ada.admin` in the config." });
    expect(await f.tracker!.listComments(f.key)).toHaveLength(2);
  });

  it("leaves other rounds alone", async () => {
    const f = await inRound({ kind: "assigned", trigger: "human" });
    await f.run("ticket.assign", { to: "ada.admin" });
    await f.run("ticket.comment", { body: "@ada.admin which tone?" });
    expect((await f.tracker!.getIssue(f.key)).assignee?.username).toBe("ada.admin");
  });
});
