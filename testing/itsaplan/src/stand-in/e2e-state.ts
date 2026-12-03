import { columnOf, memberOf } from "./model.js";
import type { ItsaplanStore, StoredActivity, StoredIssue } from "./types.js";

const usernameOf = (s: ItsaplanStore, id: string | null) => (id ? memberOf(s, id).username : null);

const valueOf = (a: StoredActivity, side: "from" | "to") =>
  (a.payload[side] as { value?: string } | undefined)?.value;

/** The username of an assignee the feed shows by display name; null for nobody. */
const assigneeOf = (s: ItsaplanStore, a: StoredActivity, side: "from" | "to") =>
  s.members.find((m) => m.name === valueOf(a, side))?.username ?? null;

/** One ticket as the test driver reads it. */
function ticketState(s: ItsaplanStore, i: StoredIssue) {
  const rows = s.activity.filter((a) => a.issueId === i.id);
  return {
    key: i.identifier,
    title: i.title,
    description: i.description,
    status: columnOf(s, i.columnId)?.name,
    assignee: usernameOf(s, i.assigneeUserId),
    parent: s.issues.find((p) => p.id === i.parentId)?.identifier ?? null,
    initiative: i.initiativeId === null ? null : String(i.initiativeId),
    fields: s.fieldValues
      .filter((v) => v.issueId === i.id)
      .map((v) => ({
        name: s.customFields.find((f) => f.id === v.fieldId)?.name,
        value: v.value,
        by: usernameOf(s, v.by),
      })),
    links: s.links.filter((l) => l.from === i.identifier),
    development: s.development
      .filter((l) => l.issueId === i.id)
      .map((l) => ({
        repository: s.repositories.find((r) => r.id === l.repositoryId)?.fullName,
        number: l.number,
        by: usernameOf(s, l.by),
      })),
    documents: s.docIssues
      .filter((l) => l.issueId === i.id)
      .map((l) => ({
        id: String(l.docId),
        title: s.docs.find((d) => d.id === l.docId)?.title,
        by: usernameOf(s, l.by),
      })),
    attachments: s.attachments
      .filter((a) => a.issueId === i.id)
      .map((a) => ({
        name: a.name,
        mimetype: a.mimetype,
        size: a.data.byteLength,
        base64: Buffer.from(a.data).toString("base64"),
      })),
    comments: rows
      .filter((a) => a.kind === "comment")
      .map((a) => ({ author: usernameOf(s, a.actorUserId), body: a.body })),
    moves: rows
      .filter((a) => a.action === "status")
      .map((a) => ({
        by: usernameOf(s, a.actorUserId),
        from: valueOf(a, "from"),
        to: valueOf(a, "to"),
      })),
    assignments: rows
      .filter((a) => a.action === "assignee")
      .map((a) => ({
        by: usernameOf(s, a.actorUserId),
        from: assigneeOf(s, a, "from"),
        to: assigneeOf(s, a, "to"),
      })),
  };
}

/** Every ticket, as the test driver checks them. */
export const ticketsState = (s: ItsaplanStore) => s.issues.map((i) => ticketState(s, i));

/** Every document with its comments, as the test driver checks them. */
export function docsState(s: ItsaplanStore) {
  return s.docs.map((d) => ({
    id: String(d.id),
    title: d.title,
    path: d.metadata["path"],
    parentId: d.parentId === null ? null : String(d.parentId),
    isPrivate: d.isPrivate,
    owner: usernameOf(s, d.ownerUserId),
    author: usernameOf(s, d.updatedByUserId),
    body: d.content,
    version: d.version,
    comments: s.docComments
      .filter((c) => c.documentId === d.id)
      .map((c) => ({
        id: c.id,
        parentId: c.parentId,
        author: memberOf(s, c.authorId!).username,
        body: c.body,
        quote: c.quote,
        resolved: c.resolvedAt !== null,
      })),
  }));
}

/** Every initiative with its tickets and the documents linked to it, as the test driver checks them. */
export function initiativesState(s: ItsaplanStore) {
  return s.initiatives.map((i) => ({
    id: String(i.id),
    title: i.title,
    status: i.status,
    tickets: s.issues.filter((t) => t.initiativeId === i.id).map((t) => t.identifier),
    docs: s.docInitiatives
      .filter((l) => l.initiativeId === i.id)
      .map((l) => ({
        id: String(l.docId),
        title: s.docs.find((d) => d.id === l.docId)?.title,
        by: usernameOf(s, l.by),
      })),
  }));
}
