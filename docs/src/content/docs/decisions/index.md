---
title: Decisions
description: Architecture decision records.
sidebar:
  order: 0
---

Each record explains one decision: the context, what was decided, and what follows from it. Records are not rewritten when a decision changes. A new record replaces the old one and links back to it.

| #                                                                    | Decision                                                                                     |
| -------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| [0001](/decisions/0001-agency-model/)                                | The agency model: catalog, team, people, office                                              |
| [0002](/decisions/0002-ports-and-adapters/)                          | Ports and adapters, one package per adapter                                                  |
| [0003](/decisions/0003-office-schedules-work/)                       | The office is the only scheduler; agents connect out; the tracker is optional                |
| [0004](/decisions/0004-trust-model/)                                 | Trusted humans, with no owner role                                                           |
| [0005](/decisions/0005-catalog-baked-and-ejectable/)                 | The catalog is baked into images and can be ejected                                          |
| [0006](/decisions/0006-runtime-neutral-permissions/)                 | A runtime-neutral permission policy                                                          |
| [0007](/decisions/0007-store-postgres-and-sqlite/)                   | The office store supports Postgres and SQLite                                                |
| [0008](/decisions/0008-hosting-and-secrets-out-of-scope/)            | Hosting and secret storage are out of scope                                                  |
| [0009](/decisions/0009-agent-sdk-runtime/)                           | The Claude Agent SDK is the primary runtime; the CLI is a fallback                           |
| [0010](/decisions/0010-context-per-work-item/)                       | Each work item has its own context                                                           |
| [0011](/decisions/0011-configurable-workflow/)                       | Workflows are configured, not hard-coded                                                     |
| [0012](/decisions/0012-apache-license/)                              | The project is licensed under the Apache License 2.0                                         |
| [0013](/decisions/0013-subprocess-sandbox-opt-in/)                   | The subprocess sandbox is opt-in                                                             |
| [0014](/decisions/0014-bubblewrap-sandbox-containers/)               | What the bubblewrap sandbox needs from a container                                           |
| [0015](/decisions/0015-allow-by-default-in-the-sandbox/)             | Allow by default inside the sandbox, with a short list of hard denies                        |
| [0016](/decisions/0016-event-pipeline/)                              | One event pipeline with three decisions                                                      |
| [0017](/decisions/0017-no-bespoke-protocol-verbs/)                   | Network and identity are the boundary, not verbs per protocol                                |
| [0018](/decisions/0018-pipeline-only/)                               | The event pipeline is the only way the office decides                                        |
| [0019](/decisions/0019-agents-make-their-acts/)                      | Agents make the pipeline's acts as themselves                                                |
| [0020](/decisions/0020-office-marks-work-started/)                   | The office marks a ticket active for the agent when its work starts                          |
| [0021](/decisions/0021-merging-is-the-agents-decision/)              | Merging is the agent's decision, woken when its pull request may be ready                    |
| [0022](/decisions/0022-act-echoes-wake-no-one/)                      | The tracker's echo of an act wakes no one                                                    |
| [0023](/decisions/0023-ticket-closes-after-merge-checks/)            | A ticket closes once the checks on its merge commit pass                                     |
| [0024](/decisions/0024-agent-memory-behind-ost-note/)                | Agent memory is kept behind `ost note`, on the volume or in the knowledge base               |
| [0025](/decisions/0025-agents-tell-humans-work-landed/)              | Agents tell a human in chat when work lands on them                                          |
| [0026](/decisions/0026-notices-lead-with-the-agents-message/)        | A notice leads with the agent's message for the human, sent whole                            |
| [0027](/decisions/0027-stale-blocks-resolve-themselves/)             | A failed merge check that passes later counts, and the PM rechecks blocks                    |
| [0028](/decisions/0028-periodic-board-sweep/)                        | The office sweeps the board and wakes the PM with what is out of step                        |
| [0029](/decisions/0029-teammates-feedback-wakes-the-author/)         | A teammate's review wakes the author, as a human's does                                      |
| [0030](/decisions/0030-peers-review-pull-requests/)                  | Peers review pull requests; the reviewer role is for outside reviews                         |
| [0031](/decisions/0031-office-link-is-a-trusted-channel/)            | The office link is a trusted channel when the team allows actions on it                      |
| [0032](/decisions/0032-pm-keeps-the-team-busy/)                      | The PM keeps the team busy: it starts work in approved initiatives and asks before a new one |
| [0033](/decisions/0033-notices-link-the-agents-references/)          | A notice links the tickets and pull requests the agent's message names                       |
| [0034](/decisions/0034-one-decision-unblocks-every-ticket/)          | One human decision unblocks every ticket waiting on it                                       |
| [0035](/decisions/0035-agent-takes-back-a-ticket-it-blocked/)        | The agent takes back a ticket it blocked when the answer unblocks it                         |
| [0036](/decisions/0036-review-stays-with-the-agent/)                 | A ticket in review stays with the agent who did the work                                     |
| [0037](/decisions/0037-peer-review-by-path/)                         | A pull request that changes another role's paths gets that role's review                     |
| [0038](/decisions/0038-lost-runs-retry-and-tell/)                    | A run lost to an agent restart is retried, then blocked and told                             |
| [0039](/decisions/0039-work-in-flight-before-new-work/)              | Work in flight runs before new work                                                          |
| [0040](/decisions/0040-pm-summarises-a-finished-initiative/)         | When an initiative finishes, the PM says what it shipped                                     |
| [0041](/decisions/0041-escalation-asks-the-human-once/)              | An escalation asks the human once, with the blocked agent's question                         |
| [0042](/decisions/0042-answers-go-to-the-blocked-agent/)             | A human's answer goes straight back to the blocked agent                                     |
| [0043](/decisions/0043-agent-follows-its-merge/)                     | An agent's own merge wakes it when it said work follows the merge                            |
| [0044](/decisions/0044-stack-not-block/)                             | A dependency on code is a stack, not a block                                                 |
| [0045](/decisions/0045-standing-request-for-changes-is-re-reviewed/) | A standing request for changes is always re-reviewed, past the review-round cap              |
| [0046](/decisions/0046-human-ask-starts-backlog-ticket/)             | A trusted human's ask on a backlog ticket starts it                                          |
