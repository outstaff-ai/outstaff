---
title: "0030: The office link is a trusted channel when the team allows actions on it"
description: With link.actions on, a note sent with an act over the office link counts as a trusted human's word for that one item; the link must then be wss://.
sidebar:
  order: 30
---

**Status:** accepted. Adds a third channel to [0004](/decisions/0004-trust-model/), next to the code host and chat.

## Context

The office link connects an office to a monitoring or management service, such as a dashboard. The `act` method lets that service unblock a blocked item or ask for review of an item in review. Each act is a tracker comment and status, decided by the pipeline like any other event ([0016](/decisions/0016-event-pipeline/), [0018](/decisions/0018-pipeline-only/)).

A blocked item usually waits on a human's answer, and an unblock carries that answer in its `note`. [0004](/decisions/0004-trust-model/) defines trust per channel, and the link was not one of them. Read as data only, the note cannot be the answer the agent waits on, so an unblock means little more than "look again now".

The service may have no sign-in. Then the link carries no user identity: `by` names the acting party, for example `dashboard`, and is only a label.

## Decision

- **The office link is a trusted channel while `link.actions` is on.** A note sent with an `act` counts as a trusted human's word for that one item. The wake's instruction says so, and says that `by` is not a verified identity.
- **Its trust rests on the connection, not on a person.** The office opens the connection to its own `link.url` and authenticates with its link token, and the team opts in with `link.actions` (default off; the office answers `forbidden` while it is off). Whoever can use the service can act, so the service guards who reaches it.
- **`link.actions` requires a `wss://` `link.url`.** Over `ws://`, anyone on the network path could pose as the service and send `act`. The team file fails validation otherwise.
- **The trust stays narrow.** It covers only the item the act names, and only the act's writes: one comment and one status. It does not widen what the agent may do beyond that ticket, and it adds nothing to who may direct the team in chat or on the code host.
- **Mentions in the note wake no one.** The note is quoted in the comment the agent posts, with its `@` mentions broken, so text sent over the link cannot wake a teammate as if the agent had written it.

## Consequences

- Unblock from a dashboard can carry the decision an item waits on, with no sign-in built first.
- A team that runs a service open to people it would not trust in chat leaves `link.actions` off, or puts the service behind its own access control.
- Once a service has sign-in, `by` can name the signed-in human. A later decision can then narrow trust to listed humans, as the `humans:` list of 0004 does for the other channels.
