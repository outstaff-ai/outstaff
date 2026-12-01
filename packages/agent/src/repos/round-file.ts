import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { RoundMarker } from "./types.js";

/**
 * The file that says the kind of the work item the agent runs now, beside the team file the runner shares with its
 * child processes. `ost git-credential` and `ost host-cli`, which git and the code host's CLI start from the agent's
 * shell, read it to issue a peer review round read-only credentials. It guards against mistakes, not against a program
 * the agent writes to get around it: that program runs as the agent, so it could remove the file.
 */
export const roundFileOf = (teamFile: string): string => join(dirname(teamFile), "round.json");

/**
 * The marker of the rounds, beside `teamFile`. A file a stopped agent left behind is removed first. `start` throws when
 * the file cannot be written, so a review never runs unmarked.
 */
export function markRounds(teamFile: string): RoundMarker {
  const file = roundFileOf(teamFile);
  // Never throws: a marker that could not be removed is replaced when the next work item starts.
  const end = () => {
    try {
      rmSync(file, { force: true });
    } catch {
      // Left as it is.
    }
  };

  end();

  return {
    start(kind) {
      writeFileSync(file, `${JSON.stringify({ kind })}\n`, { mode: 0o644 });
    },
    end,
  };
}

/** The kind of the work item running now, from the round file beside `OUTSTAFF_TEAM_FILE`; undefined outside one. */
export function roundKindOf(env: NodeJS.ProcessEnv): string | undefined {
  const teamFile = env["OUTSTAFF_TEAM_FILE"];
  if (!teamFile) {
    return undefined;
  }

  try {
    const { kind } = JSON.parse(readFileSync(roundFileOf(teamFile), "utf8")) as { kind?: unknown };
    return typeof kind === "string" ? kind : undefined;
  } catch {
    return undefined;
  }
}
