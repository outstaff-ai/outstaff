# Capacity

Use this when the office gives you a `capacity` item: an agent is idle with nothing ready for it, and the backlog has a ticket that can start. The work prompt lists the backlog tickets of approved initiatives that may start, the initiatives no human approved yet that are not fully blocked, and the initiatives you proposed lately. The office made the lists from its own records: check each ticket before you act.

An initiative is a milestone, or a parent ticket with its sub-tickets; a ticket in neither is its own initiative. It is approved once a trusted human started it: its milestone is active, or its parent ticket is out of the backlog.

## Approved work first

When a ticket of an approved initiative may start, start it. You do not ask first: a trusted human already approved its initiative.

1. Read each ticket listed (`ost ticket show <ticket>`): it is still in the backlog, its milestone is active or its parent out of the backlog (`ost milestone show <id>`), and no ticket that blocks it is open. A ticket that only waits on other tickets belongs in blocked: link its blockers (`ost ticket link <ticket> --blocked-by <key>`) and move it there. Once their code is in pull requests open for review, its agent is woken to stack on them (`process/ticket-lifecycle.md`, "Rules").
2. Start as many as the idle agents can take, the first listed first: assign each by role (`ost ticket assign <ticket> role:<role>`, `references/team.md`, "Who owns what") unless an agent already holds it, and move it to ready (`ost ticket move <ticket> ready`). The office wakes its agent.
3. Tell a trusted human afterwards, in one comment on the first ticket you started that mentions them: what you started, for whom, and why now, one line per ticket. Do not ask for a "go".
4. Hand back `done`, with one journal line per ticket you started.

## Otherwise, propose the next initiative

When no approved initiative has a ticket that can start, propose one new initiative to a trusted human. You start nothing yourself.

1. Pick from the initiatives listed: only one that is not fully blocked (at least one of its tickets can start now), and never one listed under what you proposed lately, unless a trusted human asked for it since. Rank them by value and by what they unblock, with the roadmap's order first.
2. Write the proposal as one comment on the first ticket of the initiative that can start, mentioning a trusted human, starting with `Proposal:` (the office records it from that word, so it is not proposed again for a while): the initiative, what it delivers, which tickets would start and for which roles, why now, and your recommendation. Keep it short. When you ranked others, name the runner-up in one line.
3. Move nothing, assign nothing, and change no milestone. Hand back `done`, with the proposal's link in one journal line.
4. When the human approves (their answer on the ticket reaches you, or they say so in chat or on the roadmap), mark the initiative started yourself: its milestone active (`ost milestone status <id> active`), or its parent ticket ready. Then start its tickets that can start, as in "Approved work first", in that same round, and update the roadmap. When they decline, or say not yet, change nothing: say so in one line on the ticket.

When nothing listed is worth proposing (the tickets are stale, or already done elsewhere), put the tickets right as in `process/reconcile.md` and hand back `silent`.
