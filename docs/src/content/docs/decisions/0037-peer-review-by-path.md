---
title: "0037: A pull request that changes another role's paths gets that role's review"
description: Besides the peer by the author's role, the office asks a peer of each role whose paths a pull request changes (policies.review.paths) to review those files, and the human's notice waits for each of them.
sidebar:
  order: 37
---

**Status:** accepted ([issue 727](https://github.com/outstaff-ai/outstaff/issues/727), [pull request 730](https://github.com/outstaff-ai/outstaff/pull/730)). Amends [0030](/decisions/0030-peers-review-pull-requests/): one peer by the author's role is no longer the only review the office asks for, and the human's notice waits for every review it asked for.

## Context

Under [0030](/decisions/0030-peers-review-pull-requests/) the office asks one peer to review an agent's pull request, picked by the author's role. A pull request often reaches into another role's area: a developer adds an endpoint and also changes the deployment manifests under `infra/`. Another developer reviews it, and no devops agent ever sees the manifest changes, though they are the part a developer is least able to judge.

## Decision

- **The team names reviewer roles by path**, in `policies.review.paths`: a glob over the repository's paths mapped to the roles that review the files it matches.

  ```yaml
  policies:
    review:
      paths:
        "infra/**": [devops]
        "charts/**": [devops]
  ```

  `**` matches any number of folders, `*` and `?` match within one folder, dotfiles included. A rename counts by its old and its new path. Every role listed reviews; this differs from `peers`, where the list is an order of fallbacks. The default is `{}`: no review by path.

- **The office also asks a peer of each such role.** When an agent's pull request is ready for review, the office wakes the peer by the author's role, as before, and the least busy eligible agent of each role whose paths the pull request changes. Eligible means what it means for the peer. A role is asked once however many of its paths match, and not at all when it is the role of the peer by the author's role, who reviews the whole pull request anyway. A role with nobody eligible is not asked and holds nothing.
- **The review by path is scoped.** Its `review` work item names the matching files and asks for a verdict on those only; the rest is left to the other reviewers. Its re-reviews say the same.
- **A later push can ask a role.** A push that makes the pull request change a role's paths for the first time, when no agent of that role reviewed it yet, wakes that role then. Otherwise the notice would wait for a reviewer nobody asked.
- **The office reads the changed paths** of an agent's pull request only while the team names paths, and again only when its head moves. The work state keeps them on the pull request (`WorkflowPr.files`).
- **The human's notice waits for each.** It goes when every review the office asked for ended: an agent of that role approved, or reached `policies.review.max_rounds` without approving ([0030](/decisions/0030-peers-review-pull-requests/) applies to each). An approval counts for the review of its reviewer's role; for the review by the author's role, any teammate's approval counts, except one of a role asked by path. The notice names each peer who approved and links the last one's review.
- **Re-reviews are unchanged.** After the author pushes or answers, each teammate whose request for changes or comment-only review stands is woken again.

## Consequences

- A developer's pull request that touches `infra/` is seen by a devops agent before the human is told, with its review limited to the files it knows.
- The human may wait for two or more reviews instead of one. Each is still capped at `policies.review.max_rounds`.
- Reading the changed paths costs one code host call per head of an agent's pull request, only for teams that set `policies.review.paths`.
- A role that should review whole pull requests of an author belongs in `peers`; `paths` is for parts of a pull request.
