---
title: "0030: Peers review pull requests; the reviewer role is for outside reviews"
description: The office asks a peer, by role, to review an agent's pull request once it is ready, wakes the peer again when the author answers, and leaves the final review and the merge to the team's merge settings. Both sides learn from the review. The reviewer role becomes an outside or one-off review.
sidebar:
  order: 30
---

**Status:** proposed. Replaces the design proposed in [issue 630](https://github.com/outstaff-ai/outstaff/issues/630), where one architect reviewed every pull request. Builds on [0029](/decisions/0029-teammates-feedback-wakes-the-author/), which wakes the author for a teammate's review and leaves waking the reviewer again to this decision. Keeps [0021](/decisions/0021-merging-is-the-agents-decision/): merging stays the author's decision under `policies.merge`. Amended by [0045](/decisions/0045-standing-request-for-changes-is-re-reviewed/): the cap on review rounds stops only a comment-only review, a standing request for changes is re-reviewed whatever the round, and the review that reaches the cap tells the human.

## Context

Nothing asks anyone to review an agent's pull request. The catalog tells the author to ask "a reviewer" (`ost ask`), and it has a `reviewer` role for that, so a team is assumed to keep a dedicated reviewer. Teams do not work that way: a developer's pull request is reviewed by another developer, an infrastructure change by the architect, and the architect's own change by a developer, even a less experienced one. Review is also how people learn from each other, and today an agent keeps nothing from a review of its work.

A dedicated reviewer still makes sense for a different job: an outside look such as an audit or a security review, often once, by someone who is not on the team.

## Decision

### Who reviews

- **The office asks a peer to review an agent's pull request once it is ready for review**: when it is opened not as a draft, or a draft is marked ready. It wakes the peer with a `review` work item on the pull request. The office does not request the review on the code host; it stays read-only there ([0016](/decisions/0016-event-pipeline/)). The peer reviews with `ost pr review`.
- **The team maps each author's role to the roles that review it**, in order: `policies.review.peers`. The office takes the first role in the list that has someone eligible, and the least busy person with that role (ties in team order), as it does for work assigned by role. The default:

  ```yaml
  policies:
    review:
      peers:
        developer: [developer, architect]
        devops: [devops, architect]
        architect: [architect, developer]
  ```

  A role with no entry gets no peer review, and `peers: {}` turns peer review off.

- **Eligible means** not the author, an agent, and able to review the repository: a grant on it and a code host identity. When nobody is eligible, no peer is asked, the trace says why, and the config check warns about it. The pull request goes straight to the human review, as it does today.
- **A review is read-only.** The peer comments and gives a verdict. It never pushes to the branch under review, whatever its usual permissions.
- **Only agents' pull requests.** A human picks the reviewers of their own pull request, and bots' pull requests (dependency updates) are not routed.

### The loop

- **The peer's review wakes the author**, as 0029 already does.
- **The author's answer wakes the peer again** (`re_review`). It wakes the peer when the author pushes or replies after the peer requested changes or left comments. It does not wake the peer after the peer approved.
- **The loop ends.** After `policies.review.max_rounds` rounds (default 3) without an approval, the office stops waking the peer. The author then says in the pull request that the human needs to decide. `agent_loop_guard` still applies to every wake. A disagreement the two cannot settle goes to the architect or a trusted human, as `process/review-loop.md` already says.
- **A teammate never leaves a stale request for changes.** On the code host, a standing request for changes blocks the merge until its reviewer approves, whatever the others say. Whenever a teammate agent's request for changes is still standing on a pull request that has moved on, the office wakes that teammate to update its verdict. That covers three cases: the author answered it, a trusted human approved over it, or the loop reached its cap. The teammate approves, or says in a new review what still blocks so the human can decide. This holds for any teammate's request for changes, not only the peer the office asked.

### The human's review and the merge

- **A peer's approval does not merge anything.** Merging stays a repository setting: `policies.merge.on_approval` and `policies.merge.approvers` decide whose approval wakes the author to merge, and the default approvers are `humans`. A team that keeps a human as the final reviewer leaves it that way. A team that trusts its agents adds a role to `approvers` for the repositories it chooses.
- **The human is told when it is their turn.** The notice that a pull request is open for the human (`notify_human_on_handoff`, [0025](/decisions/0025-agents-tell-humans-work-landed/)) waits while a peer review is under way. It goes out when the peer approves, or when the loop reaches its cap. It says which: approved, with any suggestions still open, or the number of rounds and the must-fix threads still open. Pushes made for the human's review do not wake the peer again, unless the human asks for the peer or the peer's request for changes still stands.

### Learning from the review

- **Both sides check for a lesson when the round ends**, with the lesson check of `references/memory.md`. The author checks what the review taught it. The peer checks what it learned from the code it read, and from the human's later review of the same pull request.
- **A teammate's words are weighed, not followed** ("Whose words count"). The agent keeps a point from a peer only when it judged the point sound and acted on it, or when the peer and the author agreed on it in the thread. It keeps the lesson in its own words, as something to do next time. A trusted human's review is kept as theirs.

### The reviewer role

- **`reviewer` becomes the role for outside reviews**: an auditor, a security reviewer or another specialist, who reviews against their own brief, not as a peer. It is no longer the default reviewer of a team's pull requests, and the catalog stops telling authors to ask one.
- **The review and re-review steps move to a shared process file** (`process/peer-review.md`), which the developer, devops and architect skills use when they are woken to review. The reviewer skill keeps its outside-review brief and uses the same file.
- **One-off engagements are a separate decision.** An outside reviewer could run once, for a pull request, a release or an audit, without being a member of the team, and the hosted product could offer it that way. That is planned later.

## Consequences

- Every agent's pull request gets a first review before a human sees it, with no reviewer to hire, and the human's review starts from the peer's verdict.
- The team decides who reviews whom and whether a peer's approval can merge. Neither is hard-coded.
- An agent's notes grow from the reviews of its work, so a human repeats a correction less often.
- Peer review costs agent runs: one per round on each side, capped by `max_rounds` and the loop guard, and counted against the team's usage limits.
- A team with one person in a role reviews across roles. Two developers review each other. A lone developer is reviewed by the architect.
- The catalog changes without a fallback: teams that relied on a `reviewer` member for every pull request now get peer review by default. Their reviewer can stay on the team, or be added to `peers` by role.
