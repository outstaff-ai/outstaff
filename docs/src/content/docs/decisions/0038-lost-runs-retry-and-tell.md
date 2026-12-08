---
title: "0038: A run lost to an agent restart is retried, then blocked and told"
description: The office retries a work item whose run was lost, with backoff and up to scheduler.lost_runs.max_losses losses in a row, then blocks it for lost runs with the cause it saw and has the agent tell a human. A redeploy or a quiet period retries it once by itself.
sidebar:
  order: 38
---

**Status:** accepted ([issue 682](https://github.com/outstaff-ai/outstaff/issues/682), [pull request 735](https://github.com/outstaff-ai/outstaff/pull/735)).

## Context

When an agent's container dies in a run (out of memory, a crash, a kill), the agent reconnects without the item and the office puts it back in the queue. A second loss in a row blocked the item with a reason only the journal kept. Under the default `blocked_notify: pm`, nobody was told: the ticket stayed active and assigned to the agent, the agent sat idle, and asked in chat it guessed at the reason. A memory limit raised afterwards brought nothing back.

## Decision

- **A lost run is retried with backoff.** A run is lost when the agent reconnects without it (the office ends it as `abandoned`) or when it goes stale (no heartbeat for `scheduler.stale_run_after_minutes`). The item goes back to the queue with its session and worktree, offered again after `scheduler.lost_runs.backoff_seconds` (default 60 seconds after the first loss, then 300; the last entry repeats). An offer the agent never accepted is not a lost run: it goes back to the queue at once and counts nothing.
- **Losses in a row block it.** At `scheduler.lost_runs.max_losses` lost runs in a row (default 3) the item is blocked for lost runs. The block reason says how many, the cause of the last loss and how the item comes back. A run that ends any other way resets the count, and so does a retry.
- **The cause is what the agent saw.** The agent keeps a small lifecycle record on its home volume (`~/.local/state/outstaff/agent.json`): marked running while it runs, with a memory sample of its container's cgroup every 15 seconds, and marked clean when it shuts down. On the next start an unclean record is reported in `hello` as the last exit, with the time it was last seen and a reason: out of memory when its anonymous memory was at 90% of the limit or more, or the kernel's `oom_kill` count rose; otherwise stopped without shutting down. Out of memory is inferred, not read from the container runtime, which the agent cannot see. `ost doctor`'s check "Unclean restarts" warns from one such exit in the last 24 hours.
- **A human hears from the agent.** The block is reported through the chat report queue, like every block the scheduler makes, but always, whatever `blocked_notify` says: the agent posts it as itself, in a direct message to the requester (or the first human), with the reason and how to retry. It is queued if the agent is offline. This is not a pipeline event: the report queue already carries the scheduler's own blocks, and adding one more report to it decides nothing new, so [0018](/decisions/0018-pipeline-only/) holds.
- **It comes back by itself once per deployment.** The agent sends a fingerprint of its deployment in `hello` (a hash of the container's host name, the agent version, the memory limit and the environment; only the hash leaves the container). When it changes, a redeploy, the office retries every item of that agent blocked for lost runs at once. Without a redeploy, the scheduler's housekeeping tick retries it once after `scheduler.lost_runs.quiet_minutes` (default 60) with no restart of the agent. Both retry only while the item's ticket is still active or in review and assigned to the agent. This is in the scheduler's tick, not in the [board sweep](/decisions/0028-periodic-board-sweep/), because the scheduler owns the item and its counts.
- **A human retries it in chat.** Asking the agent to pick it up again attaches the request to the blocked item, which is retried ([work attach](/architecture/office/#blocked-work)).
- **The agent knows why.** Its work list, in chat and in a wake, gives a blocked or held-back item's reason as the office recorded it, so asked about one it answers with that and does not guess.

## Consequences

- A container killed once or twice costs a minute or five; the item picks up where it was.
- A container killed every time blocks its item after three runs, and the human is told why, with out of memory named when it was.
- Raising the memory limit redeploys the container, which retries the item without anyone asking.
- The agent protocol changes (`hello.start`, `WorkSummary.why`), so its version goes to 6 and office and agent upgrade together.
- Items blocked by the old rule ("lost again") are not retried by themselves; a human retries them in chat.
