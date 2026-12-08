import { describe, expect, it } from "vitest";
import { noticeItem } from "#/notice.ts";

/** A message listing several items, as the office renders it: first line bulleted, the others indented, blanks bare. */
const listed = (...items: string[][]) =>
  [
    "Waiting for you:",
    ...items.flatMap((lines) => lines.map((l, i) => (i === 0 ? `- ${l}` : l ? `  ${l}` : l))),
  ].join("\n");

const shop1 = [
  "Added the greeting.",
  "Ready for your review: pull request #1, for [SHOP-1](https://t/SHOP-1)",
];

const shop2 = [
  "Fixed the failing checks.",
  "",
  "The greeting is unchanged.",
  "Ready for your review: pull request #2 (checks passed on abc1234), for [SHOP-2](https://t/SHOP-2)",
];

describe("noticeItem", () => {
  it("is the whole message when it is about one piece of work", () => {
    expect(noticeItem(shop2.join("\n"), "SHOP-2")).toBe(shop2.join("\n"));
  });

  it("is the entry about the ticket, unindented, wherever it is in a list", () => {
    expect(noticeItem(listed(shop1, shop2), "SHOP-2")).toBe(shop2.join("\n"));
    expect(noticeItem(listed(shop2, shop1), "SHOP-2")).toBe(shop2.join("\n"));
    expect(noticeItem(listed(shop2, shop1), "SHOP-1")).toBe(shop1.join("\n"));
  });

  it("is empty when the list has no entry about the ticket", () => {
    expect(noticeItem(listed(shop1, shop2), "SHOP-3")).toBe("");
  });
});
