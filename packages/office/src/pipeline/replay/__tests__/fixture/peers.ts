import type { ReplayScenario, ReplayWorld } from "#/pipeline/replay/replay.types.js";
import { at, ev, pr, ticket } from "./build.js";

const draft = pr(70, "Gift cards", { by: "sam", head: "sam/acme-150", draft: true });
const ready = { ...draft, draft: false };
const schema = pr(71, "Order schema v2", { by: "mira", head: "mira/acme-151" });
const banner = pr(72, "Holiday banner", { by: "grace-lead", head: "holiday-banner" });
const links = { 70: "ACME-150", 71: "ACME-151", 72: "ACME-152" };

const world = (
  prs: NonNullable<ReplayWorld["prs"]>,
  load: Record<string, number> = {},
): ReplayWorld => ({
  tickets: {
    "ACME-150": ticket("active", "sam"),
    "ACME-151": ticket("active", "mira"),
    "ACME-152": ticket("active", "sam"),
  },
  prs,
  links,
  load,
});

export const peerReview: ReplayScenario = {
  title: "Peers review agents' pull requests once they are ready",
  steps: [
    {
      event: ev("s15-draft", "pr.opened", "sam", { pr: 70 }, at(600), { title: "Gift cards" }),
      world: world([draft]),
    },
    {
      // The work state raises it when it sees the draft ready.
      event: ev("s15-ready", "pr.ready_for_review", "office", { pr: 70 }, at(630)),
      world: world([ready]),
    },
    {
      // The architect's pull request: no other architect, so a developer, the least busy one.
      event: ev("s15-architect", "pr.opened", "mira", { pr: 71 }, at(640), {
        title: "Order schema v2",
      }),
      world: world([ready, schema], { sam: 2, noor: 1 }),
    },
    {
      event: ev("s15-peer-review", "pr.review_submitted", "noor", { pr: 70 }, at(660), {
        state: "changes_requested",
        body: "Must-fix 1: the balance can go negative.",
      }),
      world: world([ready, schema]),
    },
    {
      event: ev(
        "s15-review-handed-back",
        "agent.handed_back",
        "noor",
        { pr: 70, ticket: "ACME-150" },
        at(661),
        { kind: "review", status: "done", workItem: "item-70-review" },
      ),
      world: world([ready, schema]),
    },
    {
      event: ev("s15-human", "pr.opened", "grace-lead", { pr: 72 }, at(670), {
        title: "Holiday banner",
      }),
      world: world([ready, schema, banner]),
    },
  ],
};
