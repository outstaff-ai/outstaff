import { describe, expect, it } from "vitest";
import { pathReviews } from "#/policies/peers.js";
import type { PeerReviewOptions } from "#/policies/peers.types.js";

const opts = (paths: PeerReviewOptions["paths"]): PeerReviewOptions => ({
  peers: {},
  paths,
  reviewers: [],
  maxRounds: 3,
});

const FILES = [
  "src/api/cards.ts",
  "infra/k8s/deploy.yaml",
  "infra/.env.example",
  "charts/shop/values.yaml",
  "src/infra/notes.md",
  "Dockerfile",
  "db/migrations/001_cards.sql",
];

describe("pathReviews", () => {
  it("names each role once, with every changed file its globs match, in the order the team file names them", () => {
    const paths = { "infra/**": ["devops"], "charts/**": ["devops", "architect"] };
    expect(pathReviews(opts(paths), FILES)).toEqual([
      {
        role: "devops",
        files: ["infra/k8s/deploy.yaml", "infra/.env.example", "charts/shop/values.yaml"],
      },
      { role: "architect", files: ["charts/shop/values.yaml"] },
    ]);
  });

  it("matches `**` across folders, `*` and `?` within one, dotfiles included, the rest literally", () => {
    const roles = (glob: string) =>
      pathReviews(opts({ [glob]: ["devops"] }), FILES)[0]?.files ?? [];

    expect(roles("**/*.sql")).toEqual(["db/migrations/001_cards.sql"]);
    expect(roles("**/infra/**")).toEqual([
      "infra/k8s/deploy.yaml",
      "infra/.env.example",
      "src/infra/notes.md",
    ]);

    expect(roles("Dockerfile")).toEqual(["Dockerfile"]);
    expect(roles("infra/*")).toEqual(["infra/.env.example"]);
    expect(roles("db/migrations/00?_cards.sql")).toEqual(["db/migrations/001_cards.sql"]);
    expect(roles("src/api/cards.t[s]")).toEqual([]);
    expect(roles("charts")).toEqual([]);
  });

  it("asks no one when no glob matches, or none is set", () => {
    expect(pathReviews(opts({ "infra/**": ["devops"] }), ["src/a.ts"])).toEqual([]);
    expect(pathReviews(opts({}), FILES)).toEqual([]);
  });
});
