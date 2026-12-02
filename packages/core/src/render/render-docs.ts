import { CatalogError } from "#/catalog/codes.js";
import { render } from "#/catalog/template.js";
import type { CatalogDoc, CatalogIssue } from "#/catalog/types.js";
import { withSkillFrontMatter } from "./frontmatter.js";
import type { DocEntry, DocRendering } from "./types.js";

const DOC_PATH = /(?<![\w/.-])(?:process|references|templates)\/[\w.-]+\.md\b/g;

const absolutize = (text: string, workdir: string | undefined): string =>
  workdir ? text.replace(DOC_PATH, (p) => `${workdir.replace(/\/+$/, "")}/${p}`) : text;

/** LF line endings and exactly one trailing newline. */
const normalize = (text: string): string => text.replace(/\r\n?/g, "\n").replace(/\n*$/, "\n");

/** An entry rendered, or the issues rendering it raised; rendered once per key and shared. */
export function renderCached(r: DocRendering, entry: DocEntry): string | CatalogIssue[] {
  let hit = r.cache.get(entry.key);
  if (hit === undefined) {
    hit = renderEntry(r, entry);
    r.cache.set(entry.key, hit);
  }

  return hit;
}

/** The entry's documents, each rendered on its own, joined by a blank line. */
function renderEntry(r: DocRendering, entry: DocEntry): string | CatalogIssue[] {
  const parts = entry.docs.map((doc) => renderDoc(r, doc));
  const issues = parts.filter((p) => typeof p !== "string").flat();
  if (issues.length) {
    return issues;
  }

  const text = (parts as string[]).join("\n");
  return entry.skillOf ? skill(text, entry, entry.docs[0]!) : text;
}

/** A role's skill gets the front matter that makes the runtime list it as a skill. */
function skill(text: string, entry: DocEntry, first: CatalogDoc): string | CatalogIssue[] {
  const role = entry.skillOf!;
  return attempt(() =>
    withSkillFrontMatter(text, { name: role.name, description: role.summary }, first.file),
  );
}

function renderDoc(r: DocRendering, doc: CatalogDoc): string | CatalogIssue[] {
  return attempt(() =>
    absolutize(normalize(render(doc.text, r.context, { file: doc.file })), r.workdir),
  );
}

function attempt(run: () => string): string | CatalogIssue[] {
  try {
    return run();
  } catch (e) {
    if (!(e instanceof CatalogError)) {
      throw e;
    }

    return e.issues;
  }
}
