import type { Logger } from "@outstaff/core";
import type { Recipient } from "@outstaff/protocol";
import type { RecipientCheck } from "#/verbs/types.js";

/** Links and markdown link targets: a handle in a pull request's URL addresses nobody. */
const LINKS = /\]\([^)]*\)|\bhttps?:\/\/[^\s<>)\]]+/giu;

/**
 * Not inside a longer word: no letter, digit or `_` next to it, nor one joined to it by `-`, `.` or `/` (`jlee/app`,
 * `jordan-smith`, `jordan.smith`). An `@` before it, or `'s` or a full stop after it, still name them.
 */
const BEFORE = String.raw`(?<![\p{L}\p{N}_]|[\p{L}\p{N}_][-./])`;
const AFTER = String.raw`(?![\p{L}\p{N}_]|[-./][\p{L}\p{N}_])`;

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");

/** Their first name, when their name has more than one word and it is not an initial. */
function firstName(name: string): string[] {
  const [first, ...rest] = name.trim().split(/\s+/u);
  return rest.length > 0 && first && first.replace(/\.$/u, "").length > 1 ? [first] : [];
}

/** Every name the recipient goes by (their name, their first name, their handles), the longest first to match whole. */
const namesOf = (r: Recipient) =>
  [r.name, ...firstName(r.name), ...r.handles]
    .map((n) => n.trim())
    .filter((n) => n.length > 0)
    .toSorted((a, b) => b.length - a.length);

/**
 * The words of `text` that name the recipient: one of their names or handles as a whole word (not inside a longer word
 * or name, nor a link), whatever its case, each once, as written.
 */
export function namesIn(text: string, recipient: Recipient): string[] {
  const names = namesOf(recipient).map(escape).join("|");
  const words = new RegExp(`${BEFORE}(?:${names})${AFTER}`, "giu");
  const found = text.replace(LINKS, " ").match(words) ?? [];
  return [...new Set(found)];
}

const quoted = (words: string[]) => words.map((w) => `"${w}"`).join(", ");

/** What `ost handback` answers, once, when its message names the human it goes to. */
export const namedRefusal = (recipient: Recipient, words: string[]): string =>
  `Not handed back yet: your message names ${quoted(words)}, and it goes to ${recipient.name} in chat. Write it to them as "you": "it is ready for you to merge", not "it needs ${words[0]} to merge". Then hand back again. If ${words.length === 1 ? "that word does" : "those words do"} not mean them, hand back again with the same message. You are asked this once per round.`;

/**
 * The round's check that the hand-back message speaks to its recipient: a message that names them (`namesIn`) is
 * refused once. Without a recipient, or a message, it passes.
 */
export function createRecipientCheck(
  recipient: Recipient | undefined,
  workItemId: string,
  log?: Logger,
): RecipientCheck {
  let refused = false;
  return {
    check(message) {
      const words = recipient && message && !refused ? namesIn(message, recipient) : [];
      if (!recipient || words.length === 0) {
        return undefined;
      }

      refused = true;
      log?.info("a hand-back was refused once: its message names its recipient", {
        workItemId,
        words,
      });

      return namedRefusal(recipient, words);
    },
  };
}
