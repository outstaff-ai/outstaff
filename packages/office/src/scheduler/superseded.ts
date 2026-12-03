import type { Logger } from "@outstaff/core";
import type { Store, WorkItem } from "#/store/types.js";

const sameSubject = (a: WorkItem, b: WorkItem) =>
  a.subject?.type === b.subject?.type && a.subject?.ref === b.subject?.ref;

/** The same work: one person's item of one kind on one subject. */
const sameWork = (a: WorkItem, b: WorkItem) =>
  a.id !== b.id && a.person === b.person && a.kind === b.kind && sameSubject(a, b);

/**
 * Closes (cancels) the person's other blocked items of the same kind on the same subject as the item just blocked: it
 * is the latest attempt at that work, and the older ones would only pile up beside it. An item with no subject
 * supersedes nothing.
 */
export async function closeSuperseded(
  store: Pick<Store, "listItems" | "updateItem" | "appendJournal">,
  log: Pick<Logger, "info">,
  item: WorkItem,
): Promise<void> {
  if (!item.subject) {
    return;
  }

  for (const old of await store.listItems({ person: item.person, status: "blocked" })) {
    if (!sameWork(old, item)) {
      continue;
    }

    await store.updateItem(old.id, { status: "canceled" });
    await store.appendJournal(
      old.id,
      "scheduler",
      `Closed: work item ${item.id}, the same work on the same subject, is blocked now and supersedes this one.`,
    );

    log.info("blocked work item superseded", { item: old.id, by: item.id, person: item.person });
  }
}
