import type { ReplayScenario } from "#/pipeline/replay/replay.types.js";
import { approved, at, ev, pr, ticket } from "./build.js";

const searchApi = pr(41, "Search API", { by: "sam", head: "sam/acme-123" });
const searchPage = pr(42, "Search page", { by: "sam", head: "sam/acme-124", base: "sam/acme-123" });
const filters = pr(43, "Search filters", { by: "sam", head: "sam/acme-125", base: "sam/acme-124" });
const stackLinks = { 41: "ACME-123", 42: "ACME-124", 43: "ACME-124" };

export const stackedMerge: ReplayScenario = {
  title: "A stacked pull request series merges",
  steps: [
    {
      event: ev("s1-open-41", "pr.opened", "sam", { pr: 41, ticket: "ACME-123" }, at(0)),
      world: {
        tickets: { "ACME-123": ticket("active", "sam") },
        prs: [searchApi],
        links: stackLinks,
      },
    },
    {
      event: ev("s1-open-42", "pr.opened", "sam", { pr: 42, ticket: "ACME-124" }, at(5)),
      world: {
        tickets: { "ACME-123": ticket("review", "sam"), "ACME-124": ticket("active", "sam") },
        prs: [searchApi, searchPage],
        links: stackLinks,
      },
    },
    {
      event: ev("s1-merge-43", "pr.merged", "ada-admin", { pr: 43, ticket: "ACME-124" }, at(20)),
      world: {
        tickets: { "ACME-123": ticket("review", "sam"), "ACME-124": ticket("review", "sam") },
        prs: [searchApi, searchPage, { ...filters, state: "merged" }],
        links: stackLinks,
      },
    },
    {
      event: ev("s1-approve-41", "pr.review_submitted", "ada-admin", { pr: 41 }, at(30), {
        state: "approved",
        body: "",
      }),
      world: {
        tickets: { "ACME-123": ticket("review", "sam"), "ACME-124": ticket("review", "sam") },
        prs: [{ ...searchApi, verdicts: [approved()] }, searchPage],
        links: stackLinks,
      },
    },
    {
      event: ev("s1-merge-41", "pr.merged", "sam", { pr: 41, ticket: "ACME-123" }, at(40)),
      world: {
        tickets: { "ACME-123": ticket("review", "sam"), "ACME-124": ticket("review", "sam") },
        prs: [{ ...searchApi, state: "merged" }, searchPage],
        links: stackLinks,
      },
      merge: {},
    },
    {
      // The deploy on the merge commit fails: the author is woken with its log, and the ticket stays open.
      event: ev(
        "s1-checks-41",
        "pr.merge_checks_failed",
        "office",
        { pr: 41, ticket: "ACME-123" },
        at(45),
        { sha: "4141414", failing: [{ name: "deploy", url: "https://github.com/run/41" }] },
      ),
      world: {
        tickets: { "ACME-123": ticket("review", "sam"), "ACME-124": ticket("review", "sam") },
        prs: [{ ...searchApi, state: "merged" }, searchPage],
        links: stackLinks,
      },
    },
  ],
};

const cart = pr(50, "Cart totals", { by: "noor", head: "noor/acme-130" });
const checkout = pr(51, "Checkout form", { by: "sam", head: "sam/acme-131" });
const cache = pr(52, "CI cache", { by: "kofi", head: "kofi/acme-132" });
const events = pr(53, "Order events", { by: "mira", head: "mira/acme-133" });
const copy = pr(54, "Copy fixes", { by: "grace-lead", head: "copy-fixes" });

export const unrelatedConflict: ReplayScenario = {
  title: "Another agent's merge changes the base under unrelated pull requests",
  steps: [
    {
      event: ev("s2-merge-50", "pr.merged", "ada-admin", { pr: 50, ticket: "ACME-130" }, at(60)),
      world: {
        tickets: {
          "ACME-130": ticket("review", "ada.admin"),
          "ACME-131": ticket("review", "ada.admin", { lastWorker: "sam" }),
          "ACME-132": ticket("active", "kofi"),
          "ACME-133": ticket("review", "ada.admin"),
        },
        prs: [{ ...cart, state: "merged" }, checkout, cache, events, copy],
        links: { 50: "ACME-130", 51: "ACME-131", 52: "ACME-132", 53: "ACME-133" },
      },
      merge: {
        before: { 52: "conflicting" },
        after: { 51: "conflicting", 52: "conflicting", 54: "conflicting" },
        requirements: {
          branch: "main",
          requiredChecks: ["ci"],
          requiredApprovals: 1,
          upToDate: true,
        },
      },
    },
    {
      event: ev(
        "s2-checks-50",
        "pr.merge_checks_passed",
        "office",
        { pr: 50, ticket: "ACME-130" },
        at(65),
        { sha: "5050505" },
      ),
      world: {
        tickets: { "ACME-130": ticket("review", "ada.admin") },
        prs: [{ ...cart, state: "merged" }],
        links: { 50: "ACME-130" },
      },
    },
  ],
};

const saved = pr(45, "Saved searches", { by: "sam", head: "sam/acme-127" });
const savedLinks = { 45: "ACME-127" };
const savedWorld = (state: "open" | "merged", status: "review" | "done" = "review") => ({
  tickets: { "ACME-127": ticket(status, "sam") },
  prs: [{ ...saved, state, verdicts: [approved()] }],
  links: savedLinks,
});

export const mergedWhileMerging: ReplayScenario = {
  title: "The human merges while the agent's merge round runs",
  steps: [
    {
      // In review, still sam's: the approval wakes sam to merge.
      event: ev("s17-approve-45", "pr.review_submitted", "ada-admin", { pr: 45 }, at(400), {
        state: "approved",
        body: "",
      }),
      world: savedWorld("open"),
    },
    {
      // A merge round acts on the pull request: its start leaves the ticket alone.
      event: ev("s17-start", "agent.started", "sam", { pr: 45, ticket: "ACME-127" }, at(401), {
        kind: "merge",
      }),
      world: savedWorld("open"),
    },
    {
      event: ev("s17-merge-45", "pr.merged", "ada-admin", { pr: 45, ticket: "ACME-127" }, at(402)),
      world: savedWorld("merged"),
      merge: {},
    },
    {
      // sam finds it merged and hands back done: nothing moves, and nothing is open for the human to review.
      event: ev("s17-back", "agent.handed_back", "sam", { pr: 45, ticket: "ACME-127" }, at(403), {
        status: "done",
        kind: "merge",
        summary: "Already merged, nothing left to do.",
        before: { status: "review", assignee: { id: "sam", kind: "agent" } },
      }),
      world: savedWorld("merged"),
    },
    {
      // The checks on the merge commit pass: done, and still sam's, who did the work.
      event: ev(
        "s17-checks-45",
        "pr.merge_checks_passed",
        "office",
        { pr: 45, ticket: "ACME-127" },
        at(405),
        { sha: "4545454" },
      ),
      world: savedWorld("merged"),
    },
  ],
};
