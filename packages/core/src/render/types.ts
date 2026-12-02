import type {
  Catalog,
  CatalogContext,
  CatalogDoc,
  CatalogIssue,
  CatalogRole,
} from "#/catalog/types.js";
import type { TeamConfig } from "#/config/types.js";
import type { Level } from "#/types.js";

export type RenderWarning = { code: string; message: string };

export type RenderedWorkdir = {
  /** Relative path (forward slashes) to text; keys are sorted. */
  files: Map<string, string>;
  role: string;

  /** The person's level, whose skills were added to the role's; null when they have none. */
  level: Level | null;

  /** Extra roles whose skills were rendered, in render order. */
  extends: string[];

  /** The role's permission profile; the runtime adapter compiles it. */
  profile: CatalogRole["permissions"];
  warnings: RenderWarning[];
};

export type RenderPersonOptions = {
  team: TeamConfig;
  handle: string;
  catalog: Catalog;

  /** Client's `.outstaff/catalog/`; same-named roles and documents replace stock ones. */
  ejected?: Catalog;

  /**
   * Absolute directory the files are written to. When set, every `process/`, `references/` and `templates/`
   * document path in the text becomes absolute below it, since agents run in other directories.
   */
  workdir?: string;

  /** URL templates for the `links` placeholders. */
  links?: Record<string, string>;
};

export type RenderTeamOptions = Omit<RenderPersonOptions, "handle">;

export type RenderToDirOptions = RenderPersonOptions & {
  out: string;

  /** Write into a non-empty directory. Existing files with the same path are overwritten. */
  force?: boolean;
};

/** Rendered output by path: rendered text, or the issues that rendering it raised. */
export type RoleCache = Map<string, string | CatalogIssue[]>;

/**
 * One output file: where it goes, its cache key (people whose files share a key get the same text),
 * and the documents it joins, in order. `skillOf` is set for a role's skill.
 */
export type DocEntry = { path: string; key: string; docs: CatalogDoc[]; skillOf?: CatalogRole };

/** What every document of one person renders with, and the output shared between people. */
export type DocRendering = {
  cache: RoleCache;
  context: CatalogContext;
  workdir: string | undefined;
};
