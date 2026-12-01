import type { Profile, TeamConfig, Vcs } from "@outstaff/core";

/** The person a credential command acts as, their role's profile and their code host. */
export interface ActingPerson {
  team: TeamConfig;
  person: string;
  profile: Profile;
  vcs: Vcs;

  /** The kind of the work item the agent runs now; undefined outside one. */
  round: string | undefined;
}
