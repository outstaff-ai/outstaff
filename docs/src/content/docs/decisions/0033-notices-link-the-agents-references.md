---
title: "0033: A notice links the tickets and pull requests the agent's message names"
description: The office links the tracker's ticket keys and the team's pull request references the agent wrote bare in its message for the human; it still sends the words whole, and the agent does not restate the item's own ticket or pull request.
sidebar:
  order: 33
---

**Status:** accepted ([issue 695](https://github.com/outstaff-ai/outstaff/issues/695), [pull request 697](https://github.com/outstaff-ai/outstaff/pull/697)). Amends [0026](/decisions/0026-notices-lead-with-the-agents-message/): the office no longer only takes out what would mention or notify someone.

## Context

Under [0026](/decisions/0026-notices-lead-with-the-agents-message/) the office posted the agent's message as written, with only the mentions taken out. A pull request or ticket the agent wrote bare (`acme#683`) reached the human as plain text. The catalog's guidance did not say that the office adds the need line, so agents also restated it: that the pull request is ready for review, and which one.

## Decision

- **The office links what the agent names bare.** After taking out mentions, it links the tracker's ticket keys, and pull requests of the team's repositories written as `owner/repo#n`, `repo#n`, or `#n` when the notice is about one repository (`pipeline/notify/links.ts`). Code, existing links and URLs stay as they are, and so does a reference the office cannot resolve.
- **The need line is the office's.** It is not linked again, and the agent's message does not restate it: not that the work is ready or blocked, nor the item's own pull request or ticket. The message names a ticket only when it is another one.
- **The words are still sent whole.** Linking adds links; it never drops or rewrites a sentence.

## Consequences

- The catalog's hand-back guidance and the PM's escalation in `process/unblock.md` lead with what changed or what the human must decide, not with the ticket.
- A Markdown link whose label is a ticket key but whose URL points elsewhere is repointed at the tracker, as in the agent's chat replies.
