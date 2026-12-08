/**
 * The part of a direct message about `key`: the whole message, or, when it lists several pieces of work ("Waiting for
 * you:"), the entry whose last line links `key`, unindented. Another piece that joins the message may come first.
 */
export function noticeItem(text: string, key: string): string {
  if (!text.startsWith("Waiting for you:\n")) {
    return text;
  }

  const entry = text
    .split(/\n(?=- )/)
    .slice(1)
    .find((e) => e.split("\n").at(-1)!.includes(`[${key}](`));

  return (entry ?? "").replace(/^- /, "").replaceAll("\n  ", "\n");
}
