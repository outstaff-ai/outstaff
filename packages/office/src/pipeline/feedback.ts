import type { Feedback } from "@outstaff/protocol";
import { chatFeedbackOf, feedbackOf } from "#/work-feedback.js";
import type { PipelineEvent } from "@outstaff/policy";

/** A hand-back as blocked: what the blocked agent handed back, for the teammate woken to unblock it. */
function blockedHandBack(event: PipelineEvent): Feedback[] {
  const summary = event.data["summary"];
  return event.data["status"] === "blocked" && typeof summary === "string"
    ? [{ actor: event.actor.id, from: "agent", kind: "blocked", body: summary, at: event.at }]
    : [];
}

/**
 * What a woken agent is shown of the event: the review, comment or chat message it carries, the answer a decision was
 * given in, or what an agent handed back as blocked.
 */
export function feedbackFor(event: PipelineEvent): Feedback[] {
  if (event.type === "agent.handed_back") {
    return blockedHandBack(event);
  }

  if (event.type === "chat.message") {
    return [{ ...chatFeedbackOf(event), at: event.at }];
  }

  // The answer a decision was given in, as the work state kept it from the comment, document comment or message.
  if (event.type === "ticket.decision_given") {
    const answer = event.data["answer"] as Feedback | undefined;
    return answer ? [answer] : [];
  }

  const found = feedbackOf(event);
  return found ? [found] : [];
}
