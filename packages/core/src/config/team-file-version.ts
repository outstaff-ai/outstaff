import { z } from "zod";
import { d } from "./schema-meta.js";

/** The schema version of team.yaml this build reads. Version 1 named a model per person; 2 names a level. */
export const TEAM_FILE_VERSION = 2;

/** `version` in team.yaml; a version 1 file is told to run the migration. */
export const teamFileVersionSchema = z
  .literal(TEAM_FILE_VERSION, {
    error: (issue) =>
      issue.input === 1
        ? `This team file is version 1, which named a model per person. Run \`ost migrate\` to move it to version ${TEAM_FILE_VERSION}, where each person has a level instead.`
        : `Must be ${TEAM_FILE_VERSION}.`,
  })
  .meta(d(`Schema version of this file; currently ${TEAM_FILE_VERSION}.`));
