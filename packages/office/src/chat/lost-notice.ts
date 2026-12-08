import type { LostSummary } from "#/scheduler/lost.types.js";

/**
 * What the agent tells a human about work blocked for lost runs, as itself: what stopped, how often its runs were lost
 * and the last cause, that it comes back by itself, and how to retry it now.
 */
export function lostNoticeText(what: string, lost: LostSummary): string {
  const quiet =
    lost.quietMinutes > 0 ? `, or after ${lost.quietMinutes} minutes with no restart` : "";

  return [
    `I stopped working on ${what}: my runs of it were lost ${lost.losses} times in a row. The last one: ${lost.cause}`,
    `I retry it by myself when my container is redeployed${quiet}. To retry it now, ask me here to pick it up again.`,
  ].join("\n");
}
