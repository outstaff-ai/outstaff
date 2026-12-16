import { teamConfig } from "#/intake/__tests__/test-support.js";
import { describe, expect, it } from "vitest";
import { presentWait } from "#/link/human-waits.js";
import type { HumanWait } from "#/workstate/index.js";

const humans = teamConfig({
  humans: [{ name: "Dana", identities: { tracker: "u-dana", vcs: "Dana-GH" } }],
}).humans;

const PR = {
  subject: "git.acme.example/acme/app#4",
  ref: { repo: { host: "git.acme.example", owner: "acme", name: "app" }, number: 4 },
  title: "fix: totals",
  url: "https://git.acme.example/acme/app/pull/4",
  approved: false,
};

const wait = (extra: Partial<HumanWait> = {}): HumanWait => ({
  waitsFor: "review",
  prs: [PR],
  humans: [],
  since: "2026-01-10T09:00:00.000Z",
  ...extra,
});

describe("presentWait", () => {
  it("names the humans from `humans` by tracker or code host identity, and null for others", () => {
    const shown = presentWait(wait({ humans: ["u-dana", "dana-gh", "lee"] }), {}, humans);
    expect(shown.humans).toEqual([
      { id: "u-dana", name: "Dana" },
      { id: "dana-gh", name: "Dana" },
      { id: "lee", name: null },
    ]);
  });

  it("takes the records' links when the adapters know none, and leaves out what is unknown", () => {
    const shown = presentWait(
      wait({
        waitsFor: "answer",
        ticket: { key: "ACME-1", title: "Totals", labels: [], updatedAt: "x" },
        question: "https://tracker.acme.example/c/1",
      }),
      {},
      undefined,
    );

    expect(shown).toEqual({
      waitsFor: "answer",
      ticket: { key: "ACME-1", title: "Totals", status: null },
      prs: [{ ref: PR.subject, title: PR.title, url: PR.url, approved: false }],
      agent: null,
      humans: [],
      since: "2026-01-10T09:00:00.000Z",
      question: "https://tracker.acme.example/c/1",
    });

    expect(presentWait(wait({ prs: [{ ...PR, url: undefined }] }), {}, []).prs[0]).toEqual({
      ref: PR.subject,
      title: PR.title,
      approved: false,
    });
  });
});
