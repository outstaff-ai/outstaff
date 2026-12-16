import type { TeamConfig } from "#/config/types.js";
import { policyOn, policyValue } from "#/policies/switches.js";
import { DEFAULT_NEEDS_HUMAN_LABEL } from "./constants.js";
import type { FeedbackFrom, WorkflowOptions } from "./types.js";

type Team = Pick<TeamConfig, "workflow" | "humans" | "policies">;

/**
 * The tracker identity of the first listed human who has one (the tracker cannot assign the others), unless
 * `policies.hand_back.fallback` is none.
 */
export function fallbackRequester(team: Pick<Team, "humans" | "policies">): string | undefined {
  return policyOn(team.policies, "hand_back.fallback")
    ? team.humans?.find((h) => h.identities.tracker)?.identities.tracker
    : undefined;
}

/**
 * What conditions and assignments read of the team: the needs-human label, who approves a merge, whose feedback on
 * an agent's pull request wakes its author, the humans, and who
 * a ticket goes back to when no requester is known (the first listed human with a tracker identity, unless `policies.hand_back.fallback` is
 * none).
 */
export function workflowOptions(
  team: Team,
): WorkflowOptions &
  Required<Pick<WorkflowOptions, "needsHumanLabel" | "approvers" | "feedbackFrom">> {
  const fallback = fallbackRequester(team);
  return {
    needsHumanLabel: team.workflow?.needs_human_label ?? DEFAULT_NEEDS_HUMAN_LABEL,
    approvers: team.policies?.merge.approvers ?? ["humans"],
    feedbackFrom: policyValue(team.policies, "feedback.from") as FeedbackFrom,
    ...(team.humans ? { humans: team.humans } : {}),
    ...(fallback ? { fallbackRequester: fallback } : {}),
  };
}
