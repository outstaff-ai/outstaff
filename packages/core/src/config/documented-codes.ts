import type { ConfigCode, WarningCode } from "./types.js";

export const documentedCodes: Record<ConfigCode | WarningCode, string> = {
  "schema.invalid_type": "A value has the wrong type.",
  "schema.invalid_value": "A value is not one of the allowed values.",
  "schema.invalid_format": "A value does not match the required format.",
  "schema.too_small": "A value, list or string is below its minimum.",
  "schema.too_big": "A value, list or string is above its maximum.",
  "schema.unknown_key": "A key is not part of the schema.",
  "schema.removed_key": "A key was removed from the schema; the message says what replaces it.",
  "config.not_found": "No team file was found in any of the places searched.",
  "config.yaml_syntax": "The team file is not valid YAML.",
  "config.read_failed": "The team file could not be read.",
  "config.git_failed": "The team repository could not be fetched or checked out.",
  "schema.invalid": "A value fails a schema rule not covered by a more specific code.",
  "catalog.invalid_version": "catalog.version is not an exact version (for example 1.0.0).",
  "repos.duplicate_name": "Two repos share the same name.",
  "repos.multiple_primary": "More than one repo has kind primary.",
  "people.duplicate_handle": "Two people share the same handle.",
  "people.missing_level":
    "A person has no level; every person has one, and their runtime picks the model from it.",
  "people.invalid_grant_key": "A repo grant key is not a repo name, kind:<kind> or *.",
  "people.unknown_repo": "A repo grant names a repo that is not listed in repos.",
  "email.missing_placeholder": "email.pattern does not contain {handle}.",
  "memory.store_unsupported":
    "memory.store is knowledge, but no knowledge integration is configured or it does not provide knowledge.notes.",
  "policies.usage_threshold_order": "defer_scheduled_at is higher than pause_automatic_at.",
  "policies.retry_backoff_order": "base_minutes is higher than cap_minutes.",
  "policies.usage_shared_unknown_person":
    "A policies.usage.shared group names someone who is not in people.",
  "policies.usage_shared_overlap": "A person appears in more than one policies.usage.shared group.",
  "policies.usage_shared_mixed_runtime":
    "A policies.usage.shared group has people on different runtimes; a group shares one credential, so one runtime.",
  "people.runtime_missing_capability":
    "A person's runtime lacks a capability every agent needs (runtime.permissions) or one the person's role needs.",
  "people.runtime_level_unmapped":
    "A person's level has no model in their runtime adapter's level-to-model map; there is no fallback to another level.",
  "people.runtime_without_usage":
    "A person's runtime reports no usage windows, so the usage policy is not applied to that person.",
  "policies.command_program":
    "A policies.commands entry names git, which repository grants govern.",
  "tools.invalid_version":
    "A tool version is a range, prefix or alias instead of an exact version.",
  "tools.duplicate": "A tool lists a verb or an extension twice, or two tools share a source.",
  "tools.rule_program": "A structured rule of a tool names a different program than the tool.",
  "tools.options_without_source": "A tool sets options but no source to pass them to.",
  "tools.reserved_option": "A tool option is version, which the tool's version field sets.",
  "tools.http_checksum":
    "A tool with an http: source has no checksum, or a platform without one, so the download is not pinned.",
  "tools.invalid_extension":
    "A tool extension is not <owner>/<repository>@<release tag or commit>.",
  "tools.unpinned_extension":
    "A tool extension names a branch or alias instead of an exact release tag or a full commit id.",
  "integrations.invalid_options": "An integration's options are rejected by its adapter.",
  "people.unknown_role": "A person's role is not in the catalog.",
  "people.unknown_extends": "An extends entry names a role that is not in the catalog.",
  "people.level_not_offered":
    "A person's level is not one their role offers; a role without levels accepts any level.",
  "people.write_without_vcs":
    "A person has a write grant but no vcs integration supports pull requests.",
  "integrations.unknown_adapter":
    "An integration names an adapter that is not installed for that port.",
  "network.invalid_url":
    "A network http grant url is not an origin (scheme, host and optional port only).",
  "network.duplicate_name": "Two network grants of the same kind share a name.",
  "network.reserved_token":
    "A network token names a secret the framework or an adapter reads, so it cannot be a service token.",
  "roles.unknown_role": "A roles entry names a role that is not in the catalog.",
  "workflow.duplicate_status_name": "Two canonical statuses map to the same tracker status name.",
  "capability.missing": "A role needs a capability that no configured integration provides.",
  "capability.optional_missing":
    "A role can use a capability that no configured integration provides.",
  "trust.default": "humans is omitted, so the default trust rule applies.",
  "people.missing_vcs_identity":
    "A person has a write grant but no identities.vcs, while a vcs integration is configured.",
  "people.missing_chat_identity":
    "A person has no identities.chat while a chat integration is configured.",
  "people.missing_tracker_identity":
    "A person has no identities.tracker while a tracker integration is configured.",
  "people.reviewer_without_github":
    "A person in the reviewer role has no repo grant, or no identities.vcs, so cannot review pull requests as themselves.",
  "identities.chat_not_member_id":
    "A chat identity is not a Slack member id (for example U0123ABCD); names never match.",
  "identities.vcs_not_login":
    "A human's vcs identity is not a GitHub login (letters, digits, hyphens or underscores, up to 39 characters).",
  "identities.vcs_not_bot_login":
    "A person's vcs identity is not a GitHub App bot login (<slug>[bot]), so the agent's own activity is not recognized.",
  "identities.tracker_empty": "A tracker identity is blank.",
  "policies.merge_unknown_repo": "policies.merge.repos names a repo that is not listed in repos.",
  "policies.custom_invalid":
    "A policies.custom entry cannot be loaded, exports no policy, or is not a policy by the @outstaff/policy schema.",
  "policies.capability_missing":
    "A policies switch is on, but the configured adapter lacks the capability it needs.",
  "policies.review_no_peer":
    "policies.review.peers names reviewers for an agent's role, but nobody of those roles can review its pull requests in a repository it writes to: an agent other than the author, with a grant on the repository and an identities.vcs.",
};
