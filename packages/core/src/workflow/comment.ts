import type { ConditionChecks } from "./evaluate.types.js";
import type { ConditionEvent } from "./types.js";

/** The agents a comment names, first mention first: the handles the office put in `data.mentions`. */
export const mentionedBy = (event: ConditionEvent): string[] => {
  const found = event.data["mentions"];
  return Array.isArray(found)
    ? [...new Set(found.filter((m): m is string => typeof m === "string" && m !== ""))]
    : [];
};

/** Whether the event carries text: a non-blank body, or comments. */
function hasBody(event: ConditionEvent): boolean {
  const body = event.data["body"];
  const comments = event.data["comments"];

  return (
    (typeof body === "string" && body.trim() !== "") ||
    (Array.isArray(comments) && comments.length > 0)
  );
}

/** The conditions on a comment's text. */
export const COMMENT_CHECKS: Pick<
  ConditionChecks,
  "has_body" | "body_starts_with" | "agent_mentioned"
> = {
  has_body: (wanted, ctx) => {
    const has = hasBody(ctx.event);
    return {
      ok: has === wanted,
      detail: `event ${has ? "has" : "has no"} body, wanted ${wanted ? "one" : "none"}`,
    };
  },
  body_starts_with: (wanted, ctx) => {
    const body = ctx.event.data["body"];
    const starts = typeof body === "string" && body.trimStart().startsWith(wanted);
    return { ok: starts, detail: `comment ${starts ? "starts" : "does not start"} with ${wanted}` };
  },
  agent_mentioned: (wanted, ctx) => {
    const found = mentionedBy(ctx.event);
    return {
      ok: found.length > 0 === wanted,
      detail: `comment mentions ${found.length === 0 ? "no agent" : `[${found.join(", ")}]`}, wanted ${wanted ? "an agent mentioned" : "none"}`,
    };
  },
};
