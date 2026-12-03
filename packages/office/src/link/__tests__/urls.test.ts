import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openStore, type Store } from "#/store/index.js";
import { itemUrls } from "#/link/urls.js";
import type { SubjectLinks } from "#/link/link.types.js";

const REPO = { host: "github.com", owner: "acme-example", name: "shop" };

const LINKS: SubjectLinks = {
  ticket: (key) => `https://tracker.acme.example/issue/${key}`,
  pr: (pr) => `https://github.com/${pr.repo.owner}/${pr.repo.name}/pull/${pr.number}`,
  doc: (id) => `https://wiki.acme.example/docs/${id}`,
};

describe("itemUrls", () => {
  let store: Store;
  beforeEach(async () => {
    store = await openStore("sqlite::memory:");
  });

  afterEach(async () => {
    await store.close();
  });

  it("links a ticket item to its ticket", async () => {
    expect(await itemUrls(store, LINKS, { type: "ticket", ref: "ACME-1" })).toEqual({
      ticket: "https://tracker.acme.example/issue/ACME-1",
    });
  });

  it("links a pull request item to the pull request and its ticket, from the work state", async () => {
    await store.upsertSubject("pr", "github.com/acme-example/shop#9", {
      ref: { repo: REPO, number: 9 },
      ticket: "ACME-2",
    });

    await store.upsertSubject("pr", "github.com/acme-example/shop#10", {
      ref: { repo: REPO, number: 10 },
    });

    expect(
      await itemUrls(store, LINKS, { type: "pr", ref: "github.com/acme-example/shop#9" }),
    ).toEqual({
      ticket: "https://tracker.acme.example/issue/ACME-2",
      pr: "https://github.com/acme-example/shop/pull/9",
    });

    expect(
      await itemUrls(store, LINKS, { type: "pr", ref: "github.com/acme-example/shop#10" }),
    ).toEqual({ pr: "https://github.com/acme-example/shop/pull/10" });

    expect(
      await itemUrls(store, LINKS, { type: "pr", ref: "github.com/acme-example/shop#11" }),
    ).toEqual({ pr: "https://github.com/acme-example/shop/pull/11" });

    expect(await itemUrls(store, LINKS, { type: "pr", ref: "not-a-pr-ref" })).toEqual({});
  });

  it("links a document item to the document and the ticket it was written for", async () => {
    await store.upsertSubject("doc", "plan-1", { id: "plan-1", ticket: "ACME-3" });

    expect(await itemUrls(store, LINKS, { type: "doc", ref: "plan-1" })).toEqual({
      ticket: "https://tracker.acme.example/issue/ACME-3",
      doc: "https://wiki.acme.example/docs/plan-1",
    });

    expect(await itemUrls(store, LINKS, { type: "doc", ref: "plan-2" })).toEqual({
      doc: "https://wiki.acme.example/docs/plan-2",
    });
  });

  it("leaves out what the adapters can't link, and has nothing for other subjects or none", async () => {
    expect(await itemUrls(store, {}, { type: "ticket", ref: "ACME-1" })).toEqual({});
    expect(await itemUrls(store, LINKS, { type: "chat", ref: "C1:1.2" })).toEqual({});
    expect(await itemUrls(store, LINKS, null)).toEqual({});
  });
});
