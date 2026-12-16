import type { Logger, Vcs } from "@outstaff/core";
import type { Store } from "#/store/types.js";

/** What the check reads: the work state's pull requests, the code host, and the team's agents by their login. */
export interface StaleReReviewDeps {
  store: Pick<Store, "getSubject">;
  vcs: Pick<Vcs, "reviewState" | "conversation" | "reviewThreads">;

  /** Lower-cased code host login to the agent's handle (`vcsAgentLogins`). */
  agents: ReadonlyMap<string, string>;
  logger: Pick<Logger, "warn">;
}
