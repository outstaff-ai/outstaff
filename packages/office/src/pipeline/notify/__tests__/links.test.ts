import type { TeamConfig } from "@outstaff/core";
import { describe, expect, it } from "vitest";
import { createNoticeLinker } from "#/pipeline/notify/links.js";

const SHOP = { name: "shop", url: "github.acme.example/acme/shop", kind: "primary" };
const OPS = { name: "infra", url: "https://github.acme.example/acme/ops.git", kind: "infra" };
const team = (repos = [SHOP, OPS]) =>
  ({
    repos,
    integrations: { tracker: { adapter: "itsaplan", project: "ACME" } },
  }) as unknown as TeamConfig;

const vcs = {
  links: {
    pr: (r: { owner: string; name: string }, n: number) =>
      `https://g/${r.owner}/${r.name}/pull/${n}`,
  },
};

const tracker = {
  links: {
    issue: (key: string) => `https://t/${key}`,
    comment: (key: string) => `https://t/${key}`,
  },
};

const SHOP_PR = { prs: [{ ref: "acme/shop#9" }] };
const NONE = { prs: [] };
const linker = (repos?: (typeof SHOP)[]) => createNoticeLinker({ team: team(repos), vcs, tracker });

describe("createNoticeLinker", () => {
  it("links the team's repository references by owner and name, or by name", () => {
    expect(linker()("Fixed acme/shop#12 and ops#3, after infra#4 and Acme/Ops#5.", NONE)).toBe(
      "Fixed [acme/shop#12](https://g/acme/shop/pull/12) and [ops#3](https://g/acme/ops/pull/3), after [infra#4](https://g/acme/ops/pull/4) and [Acme/Ops#5](https://g/acme/ops/pull/5).",
    );
  });

  it("leaves a repository the team does not work in, and a name two of its repositories share", () => {
    const twins = [SHOP, { ...OPS, url: "github.acme.example/other/shop" }];
    expect(linker(twins)("See other/app#2, app#3 and shop#4.", SHOP_PR)).toBe(
      "See other/app#2, app#3 and shop#4.",
    );
  });

  it("links the tracker's ticket keys", () => {
    expect(linker()("ACME-12 is done; acme-13 is not a key.", NONE)).toBe(
      "[ACME-12](https://t/ACME-12) is done; acme-13 is not a key.",
    );
  });

  it("links a bare #n to the one repository the item is about", () => {
    expect(linker()("Rebased on #8.", SHOP_PR)).toBe(
      "Rebased on [#8](https://g/acme/shop/pull/8).",
    );

    expect(linker([SHOP])("Rebased on #8.", NONE)).toBe(
      "Rebased on [#8](https://g/acme/shop/pull/8).",
    );
  });

  it("leaves a bare #n when the item is about several repositories, or none of the team's", () => {
    const both = { prs: [{ ref: "acme/shop#9" }, { ref: "acme/ops#2" }] };
    expect(linker()("Rebased on #8.", both)).toBe("Rebased on #8.");
    expect(linker()("Rebased on #8.", NONE)).toBe("Rebased on #8.");
    expect(linker()("Rebased on #8.", { prs: [{ ref: "else/where#1" }] })).toBe("Rebased on #8.");
  });

  it("leaves code spans, fenced code, links, URLs and entities alone", () => {
    const text = [
      "Ran `git log acme/shop#1 ACME-1` and [ACME-2](https://t/ACME-2), [the fix](https://g/x#3).",
      "See https://g/acme/shop/pull/4#5, <https://g/y#6> and &#39; then acme/shop#7.",
      "```",
      "acme/shop#8 ACME-3",
      "~~~ not a close",
      "```",
      "~~~~",
      "#9",
      "~~~",
      "~~~~",
      "Last #10",
    ].join("\n");

    expect(linker()(text, SHOP_PR)).toBe(
      text
        .replace("acme/shop#7", "[acme/shop#7](https://g/acme/shop/pull/7)")
        .replace("Last #10", "Last [#10](https://g/acme/shop/pull/10)"),
    );
  });

  it("links only ticket keys without the code host's links, and nothing without repositories or tracker", () => {
    const text = "ACME-1 in acme/shop#2.";
    expect(createNoticeLinker({ team: team(), tracker })(text, NONE)).toBe(
      "[ACME-1](https://t/ACME-1) in acme/shop#2.",
    );

    expect(createNoticeLinker({ team: {}, vcs })(text, NONE)).toBe(text);
    expect(createNoticeLinker({ team: team(), vcs })(text, NONE)).toBe(
      "ACME-1 in [acme/shop#2](https://g/acme/shop/pull/2).",
    );
  });
});
