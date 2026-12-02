import type { RemovedKeys } from "./types.js";

/** The message for a key the event pipeline replaced (decision 0018). */
const pipeline = (key: string, instead: string) =>
  `${key} was removed: the event pipeline is the only way the office decides (decision 0018). ${instead}`;

const policy = (key: string, ids: string) =>
  pipeline(key, `To turn the behaviour off, set pipeline.policies.<id>.enabled: false for ${ids}.`);

const MODEL_INSTEAD =
  "Set the level of each person with people[].level in team.yaml; their runtime adapter picks the model from it.";

/** Removed from team.yaml, including the options of the adapters it names. */
export const REMOVED_TEAM_KEYS: RemovedKeys = {
  "network.adb":
    "network.adb was removed. Let the agent reach the device through the deployment's network policy (for example a Kubernetes NetworkPolicy) and declare adb under tools, with deny rules for the commands it must not run.",
  "runtime.model": `The runtime's model option was removed: there is no default model. ${MODEL_INSTEAD}`,
  "people.model":
    "people[].model was removed in team.yaml version 2: set people[].level instead (junior, mid, senior or principal), and the person's runtime adapter picks the model from it. For the Claude runtime, sonnet is mid and opus is senior. `ost migrate` rewrites the file.",
  "office.pipeline": pipeline(
    "office.pipeline",
    "It always runs; remove the key. Change its policies under pipeline.policies.",
  ),
  "workflow.preset": pipeline(
    "workflow.preset",
    "The presets are gone; the default policies apply. Change them under pipeline.policies.",
  ),
  "workflow.rules": pipeline(
    "workflow.rules",
    "Turn a default policy off, narrow it (when) or change its instruction under pipeline.policies.<id>.",
  ),
  "workflow.templates": pipeline(
    "workflow.templates",
    "The office posts no comment templates; change what a woken agent is told with pipeline.policies.<id>.instruction.",
  ),
  "feedback.merged_prs": policy("policies.feedback.merged_prs", "merged_feedback_to_author"),
  "feedback.doc_comments": policy("policies.feedback.doc_comments", "doc_comment_to_agent"),
  "feedback.ticket_comments": policy(
    "policies.feedback.ticket_comments",
    "ticket_comment_to_agent and ticket_comment_to_last_worker",
  ),
  "feedback.mentions": pipeline(
    "policies.feedback.mentions",
    "A comment that mentions an agent wakes that agent (ticket_comment_to_mentioned_agent, doc_comment_to_agent); the agent takes the ticket itself if the comment asks it to.",
  ),
  "hand_back.reassign": policy(
    "policies.hand_back.reassign",
    "hand_back_done and hand_back_blocked, which move the ticket and give it to the requester",
  ),
  "policies.conflicts": policy("policies.conflicts", "rebase_to_author"),
  "retry.on_signal": pipeline(
    "policies.retry.on_signal",
    "A human's comment, review or assignment wakes the agent with a new round through the pipeline's policies; remove the key.",
  ),
  "agent_loop_guard.max_runs_per_item_per_hour":
    "policies.agent_loop_guard.max_runs_per_item_per_hour was renamed to max_runs_per_subject_per_hour: the loop guard counts a person's runs on one ticket, pull request or document across its work items.",
  "tickets.start_moves_active": pipeline(
    "policies.tickets.start_moves_active",
    "The agent moves its ticket to active when it starts the work; remove the key.",
  ),
};

/** Removed from a catalog role's role.yaml. */
export const REMOVED_ROLE_KEYS: RemovedKeys = {
  default_model: `default_model was removed: there is no default model. ${MODEL_INSTEAD}`,
  toolset:
    "toolset was removed: the role's permission profile picks its toolsets, every toolset whose profiles include it.",
};

/**
 * What to do instead of the removed key at `path`, or undefined when it is merely unknown. List indexes are skipped,
 * so `people.model` matches `people[3].model`.
 */
export function removedKey(
  path: readonly (string | number)[],
  removed: RemovedKeys,
): string | undefined {
  const keys = path.filter((p) => typeof p === "string");
  return removed[keys.slice(-2).join(".")];
}
