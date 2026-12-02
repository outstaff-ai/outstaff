import { z } from "zod";
import { d } from "./schema-meta.js";

/** The schema version of team.yaml this build reads. Version 1 named a model per person; 2 names a level. */
export const TEAM_FILE_VERSION = 2;

/** `version` in team.yaml; a version 1 file is told to run the migration. */
export const teamFileVersionSchema = z
  .literal(TEAM_FILE_VERSION, {
    error: (issue) =>
      issue.input === 1
        ? `This team file is version 1, which named a model per person. Set version to ${TEAM_FILE_VERSION} and replace each person's model with a level (for Claude, sonnet is mid and opus is senior).`
        : `Must be ${TEAM_FILE_VERSION}.`,
  })
  .meta(d(`Schema version of this file; currently ${TEAM_FILE_VERSION}.`));
