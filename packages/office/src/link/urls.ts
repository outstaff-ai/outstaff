import type { PrRef } from "@outstaff/core";
import type { WorkItem } from "#/store/types.js";
import type { DocRecord, PrRecord } from "#/workstate/index.js";
import type { LinkStore, SubjectLinks } from "./link.types.js";

const link = <T>(make: ((value: T) => string) | undefined, value: T | undefined) =>
  make && value !== undefined ? make(value) : undefined;

/** Links to a ticket, a pull request and a document from the adapters; one they can't resolve is left out. */
export function subjectUrls(
  links: SubjectLinks,
  subject: { ticket?: string; pr?: PrRef; doc?: string },
): { ticket?: string; pr?: string; doc?: string } {
  const urls = {
    ticket: link(links.ticket, subject.ticket),
    pr: link(links.pr, subject.pr),
    doc: link(links.doc, subject.doc),
  };

  return Object.fromEntries(Object.entries(urls).filter(([, url]) => url !== undefined));
}

type Subject = NonNullable<WorkItem["subject"]>;
type Store = Pick<LinkStore, "getSubject">;

const recordOf = async <T>(store: Store, type: string, ref: string) =>
  (await store.getSubject(type, ref))?.data as T | undefined;

const PR_REF = /^(?<host>[^/#]+)\/(?<owner>[^/#]+)\/(?<name>[^/#]+)#(?<number>\d+)$/;

/** A pull request item's ref, `<host>/<owner>/<name>#<number>`; undefined for any other shape. */
export function parsePrRef(ref: string): PrRef | undefined {
  const groups = PR_REF.exec(ref)?.groups;

  if (!groups?.host || !groups.owner || !groups.name || !groups.number) {
    return undefined;
  }

  return {
    repo: { host: groups.host, owner: groups.owner, name: groups.name },
    number: Number(groups.number),
  };
}

/** A pull request's ref and ticket from the work state; the ref from the item alone when the office has no record yet. */
async function ofPr(store: Store, ref: string) {
  const pr = await recordOf<PrRecord>(store, "pr", ref);
  if (pr) {
    return { pr: pr.ref, ...(pr.ticket ? { ticket: pr.ticket } : {}) };
  }

  const parsed = parsePrRef(ref);
  return parsed ? { pr: parsed } : {};
}

/** A document and the ticket it was written for, when the work state knows it. */
async function ofDoc(store: Store, ref: string) {
  const doc = await recordOf<DocRecord>(store, "doc", ref);
  return { doc: ref, ...(doc?.ticket ? { ticket: doc.ticket } : {}) };
}

const BY_TYPE: Record<
  string,
  (store: Store, ref: string) => Promise<Parameters<typeof subjectUrls>[1]>
> = {
  ticket: async (_store, ref) => ({ ticket: ref }),
  pr: ofPr,
  doc: ofDoc,
};

/** Links to what an item is about: its ticket, pull request or document, and the ticket of a pull request or document. */
export async function itemUrls(
  store: Store,
  links: SubjectLinks,
  subject: WorkItem["subject"],
): Promise<{ ticket?: string; pr?: string; doc?: string }> {
  const of = subject ? BY_TYPE[subject.type] : undefined;
  return of ? subjectUrls(links, await of(store, (subject as Subject).ref)) : {};
}
