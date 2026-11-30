import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { WorkflowEvent } from "@outstaff/core";
import { openStore, type Store } from "#/store/index.js";
import { act } from "#/link/act.js";
import type { OfficeLinkOptions } from "#/link/link.types.js";

describe("act", () => {
  let store: Store;
  let judged: Array<{ event: WorkflowEvent; source: string; externalId: string }>;
  let ticketStatus: string | undefined;

  const options = (extra: Partial<OfficeLinkOptions> = {}) =>
    ({
      store,
      actions: true,
      judge: async (event: WorkflowEvent, meta: { source: string; externalId: string }) =>
        void judged.push({ event, ...meta }),
      workState: { ticket: () => (ticketStatus ? { status: ticketStatus } : undefined) },
      clock: { now: () => new Date("2026-11-30T10:00:00.000Z") },
      ...extra,
    }) as unknown as OfficeLinkOptions;

  const item = async (status: "blocked" | "done", subject = { type: "ticket", ref: "ACME-7" }) => {
    const created = await store.enqueue({
      person: "sam",
      kind: "assigned",
      title: "ACME-7",
      trigger: "human",
      subject,
    });

    await store.updateItem(created.id, { status });
    return created.id;
  };

  beforeEach(async () => {
    store = await openStore("sqlite::memory:");
    judged = [];
    ticketStatus = "blocked";
  });

  afterEach(async () => {
    await store.close();
  });

  it("is forbidden unless the team file allows actions", async () => {
    const id = await item("blocked");
    const params = {
      item: id,
      action: "unblock",
      by: "dashboard",
      note: "Use the sandbox.",
    } as const;

    for (const extra of [
      { actions: false },
      { judge: undefined },
    ] as Partial<OfficeLinkOptions>[]) {
      expect(await act(options(extra), "r1", params)).toMatchObject({
        error: { code: "forbidden" },
      });
    }

    expect(judged).toEqual([]);
  });

  it("unblocks by recording a link.acted event for the pipeline, and writes nothing itself", async () => {
    const id = await item("blocked");
    const response = await act(options(), "r1", {
      item: id,
      action: "unblock",
      by: "@dash\nboard",
      note: "Use the sandbox.",
    });

    expect(response).toMatchObject({ id: "r1", result: { item: { id, status: "blocked" } } });
    expect(judged).toEqual([
      {
        source: "link",
        externalId: `unblock:${id}:2026-11-30T10:00:00.000Z`,
        event: {
          type: "link.acted",
          subject: { ticket: "ACME-7" },
          actor: { kind: "automation", id: "link" },
          data: {
            action: "unblock",
            by: "dashboard",
            note: "Use the sandbox.",
            at: "2026-11-30T10:00:00.000Z",
          },
        },
      },
    ]);

    expect(await store.readJournal(id)).toEqual([]);
  });

  it("answers invalid for a stale or incomplete unblock, and not_found for an unknown item", async () => {
    const blocked = await item("blocked");
    const done = await item("done");
    const unblock = { action: "unblock", by: "dashboard", note: "Go." } as const;
    expect(await act(options(), "a", { ...unblock, item: done })).toMatchObject({
      error: { code: "invalid" },
    });

    expect(
      await act(options(), "b", { item: blocked, action: "unblock", by: "dashboard" }),
    ).toMatchObject({
      error: { code: "invalid", message: expect.stringContaining("note") },
    });

    expect(await act(options(), "c", { ...unblock, item: "nope" })).toMatchObject({
      error: { code: "not_found" },
    });

    const other = await item("blocked", { type: "doc", ref: "7" });
    expect(await act(options(), "d", { ...unblock, item: other })).toMatchObject({
      error: { code: "invalid" },
    });

    expect(judged).toEqual([]);
  });

  it("refuses to unblock a ticket a human has already moved on", async () => {
    const id = await item("blocked");
    ticketStatus = "active";
    expect(
      await act(options(), "r1", { item: id, action: "unblock", by: "dashboard", note: "Go." }),
    ).toMatchObject({
      error: { code: "invalid", message: expect.stringContaining("active") },
    });

    expect(judged).toEqual([]);
  });

  it("asks for review with an event without a note, leaving the item as it is", async () => {
    const id = await item("done");
    ticketStatus = "review";
    const response = await act(options(), "r1", { item: id, action: "review", by: "  " });

    expect(response).toMatchObject({ result: { item: { id, status: "done" } } });
    expect(judged[0]!.event).toMatchObject({
      type: "link.acted",
      data: { action: "review", by: "dashboard" },
    });

    expect(judged[0]!.event.data).not.toHaveProperty("note");
  });

  it("refuses review when the ticket is not in review", async () => {
    const id = await item("done");
    ticketStatus = "active";
    expect(
      await act(options(), "r1", { item: id, action: "review", by: "dashboard" }),
    ).toMatchObject({
      error: { code: "invalid", message: expect.stringContaining("active") },
    });

    ticketStatus = undefined;
    expect(
      await act(options(), "r2", { item: id, action: "review", by: "dashboard" }),
    ).toMatchObject({
      error: { code: "invalid", message: expect.stringContaining("unknown") },
    });

    expect(judged).toEqual([]);
  });
});
