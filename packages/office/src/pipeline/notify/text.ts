import type { Comment } from "@outstaff/core";
import type { NoticeDeskOptions, QuestionNotice } from "./notify.types.js";

type TextOptions = Pick<NoticeDeskOptions, "tracker" | "team" | "logger">;

/** The agent's latest comment on the ticket; none when it wrote none or the tracker cannot be read. */
export async function latestComment(
  opts: TextOptions,
  as: string,
  ticket: string,
): Promise<Pick<Comment, "body" | "url"> | undefined> {
  const identity = opts.team.people.find((p) => p.handle === as)?.identities?.tracker ?? as;
  try {
    const comments = (await opts.tracker?.listComments(ticket)) ?? [];
    return comments
      .filter((c) => c.author.id === identity || c.author.username === identity)
      .toSorted((a, b) => Date.parse(a.at) - Date.parse(b.at))
      .at(-1);
  } catch (error) {
    opts.logger.warn("notify: could not read the ticket's comments", {
      ticket,
      error: String(error),
    });

    return undefined;
  }
}

/**
 * What is needed, for a notice with no hand-back text (an agent gave a blocked ticket to a human itself): the agent's
 * latest comment on the ticket, which says what it needs.
 */
export async function escalationText(
  opts: TextOptions,
  as: string,
  ticket: string,
): Promise<string | undefined> {
  return (await latestComment(opts, as, ticket))?.body;
}

const linked = (label: string, url: string) => (url ? `[${label}](${url})` : label);

/**
 * The words of a notice that carries an agent's question (`question`): for a blocked one, the question itself (the
 * agent's latest comment on the ticket), linked, then the sender's own line; for a reminder, only the link, never the
 * question again. Without the comment, the sender's line alone.
 */
export async function questionText(
  opts: TextOptions,
  g: QuestionNotice,
): Promise<string | undefined> {
  const asked =
    g.question && g.ticket ? await latestComment(opts, g.question, g.ticket) : undefined;

  if (!asked) {
    return g.need === "reminder" ? "A reminder: this still waits on your answer." : g.text;
  }

  const link = linked(`${g.question}'s question`, asked.url);
  if (g.need === "reminder") {
    return `A reminder: ${link} still waits on your answer.`;
  }

  return [`${link}:`, asked.body.trim(), ...(g.text ? ["", g.text] : [])].join("\n");
}
