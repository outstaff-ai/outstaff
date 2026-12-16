import type { LinkMessageMeta, LinkMessageType, LinkMethod } from "./types.js";

export const LINK_MESSAGE_META: Record<LinkMessageType, LinkMessageMeta> = {
  welcome: {
    from: "service",
    summary:
      "First message after the service accepts the connection: which office this is. The office answers requests and sends notifications only after it.",
  },
  hello: {
    from: "office",
    summary: "Sent right after the `welcome`: the office's team, version and pipeline mode.",
  },
  request: {
    from: "service",
    summary:
      "Asks the office for data; see Methods. Answered by one `response` with the same `id`.",
  },
  response: {
    from: "office",
    summary: "The answer to a `request`: its `result`, or an `error`.",
  },
  people: {
    from: "office",
    summary:
      "Every person with the item it works on and its queue, as the `people` method gives it. Sent when the welcome comes and whenever it changes, at most about once a second.",
  },
  trace: {
    from: "office",
    summary: "An event the pipeline judged, as soon as the office records its trace.",
  },
  item: {
    from: "office",
    summary:
      "A work item was queued or its status changed, with what a list of items shows (title, subject, kind, person, status), so a service can patch its list without asking.",
  },
  health: {
    from: "office",
    summary:
      "The doctor checks, as the `health` method gives them. Sent when the welcome comes and whenever a check is added, removed or changes, not when a run only confirms them.",
  },
  waiting_on_humans: {
    from: "office",
    summary:
      "What waits on a human, as the `waiting_on_humans` method gives it. Sent when the welcome comes and whenever the list changes, not when only its time does.",
  },
  ping: { from: "both", summary: "Checks that the other side is there; answer with `pong`." },
  pong: { from: "both", summary: "Answers `ping`." },
};

export const LINK_METHOD_META: Record<LinkMethod, string> = {
  people:
    "The people snapshot: each person, connected or not, with their level, the item it works on and its queue in run order, each with why it is queued; and every catalog role with its title and the levels it offers, lowest first.",
  events:
    "Traces of the events the pipeline judged, newest first, filtered on the office, with the `total` that match. Page with `before` = `nextBefore`.",
  event: "One event's trace, by event id. `not_found` when the office has none.",
  items:
    "Work items, newest first by when they were created, optionally of one status or person, with the `total` that match. Page with `before` = `nextBefore`.",
  item: "One work item with its runs, the end of its journal and the traces of the events that queued or joined it. `not_found` when there is no such item.",
  act: "Acts on one work item as the service asks: `unblock` a blocked item (the office records the act as an event, and the pipeline has the agent comment `note` on its ticket, move it to ready and be woken with the note, which it reads as data) or ask for `review` of a ticket in review (a comment on the ticket; nobody is woken). The office writes only a tracker comment and status (decision 0016) and does it only when the team file sets `link.actions` (else `forbidden`). `invalid` when `note` is missing for `unblock` or the item or its ticket is not in the state the action needs (a blocked item on a blocked ticket; a ticket in review), `not_found` when there is no such item. Answers with the item as it is when the event was judged, which for an unblock is still blocked until the agent has made its changes.",
  activity:
    "How much happened in each of the last few windows of time (default the last hour and the last day): events that happened and work items created. Exact, since the office counts them in its store.",
  usage:
    "Tokens and API-equivalent cost of agent runs that finished in a window (default all of them): per person, with the part of each person's runs that names no ticket (unattributed), and per day. The cost is what the tokens cost at API list prices, not what a subscription bills.",
  ticket_usage:
    "One ticket's tokens and API-equivalent cost: its own runs (the runs of every work item whose subject or references name it) by person, model and kind of round, and its total with its sub-tickets rolled up, as the tracker says which they are.",
  period_usage:
    "Tokens, API-equivalent cost and working time of agent runs in a period, in a time zone, as totals and grouped by any of person, subject, model, day and month. Only time inside runs counts: queued, waiting and blocked time counts nowhere. A run that crosses the period's edges, or a day or month boundary in `tz`, is split there: its time where it fell, and its tokens and cost in proportion to its time on each side. Tokens and cost are zero when the team does not track usage (`usage.track_cost`).",
  waiting_on_humans:
    "What waits on a human, oldest first, derived from the tickets and pull requests rather than from work items, since an agent's hand-back for review leaves its item done: each ticket in review (to `merge` when every open pull request of it is approved and agents do not merge them, else to `review`; one with a request for changes standing on an open pull request is back with its agent and left out), each open pull request of an agent without a ticket, not a draft and with no request for changes standing, and each blocked ticket that waits on a human's `answer` (it is with a human, the PM escalated its question to one, or its agent asked one on it since it was blocked). Each entry names the ticket and pull requests with their links, the agent, who it waits on and since when.",
  health:
    "The doctor checks: the ones the office runs at start, every day at `office.doctor.daily_at`, on demand and, while one fails or warns, every `office.doctor.retry_minutes`, and the ones each agent reports when it starts. A failing check stays failing until a later run passes.",
};
