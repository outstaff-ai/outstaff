# Initiative done

Use this when the office gives you an `initiative_done` item: an initiative finished. It is a milestone whose last unfinished ticket closed, or a parent ticket in no milestone that is closed with all of its sub-tickets. The work prompt lists what the office knows of it: its tickets done with their merged pull requests, those canceled, the follow-ups filed from its work that are still in the backlog, who worked on it, when, its cost and agent time where the office has them, and whom to tell. The office keeps finished tickets for a while only, and made the lists from its own records: check them before you write.

1. Check it is finished: `ost milestone show <id>` for a milestone, `ost ticket show <ticket>` for a parent. If anything in it is still open, nothing is finished: hand back `silent`. If you already put a `Shipped:` comment on it for the same tickets, hand back `silent` too.
2. Close a milestone (`ost milestone status <id> done`). A parent is closed already.
3. Read each canceled ticket for why it was canceled, and each follow-up for what it holds.
4. Write the summary for a human reader, as one comment on the ticket the item is on (the parent, or the milestone's last ticket that closed), starting with `Shipped:`:
   - what was delivered, in a few lines: what a user or the team can now do, not the list of tickets;
   - what was cut or deferred, and why;
   - the follow-ups and the open risks;
   - links to the main pull requests and tickets, and the cost and agent time when the prompt gives them.

   Do not repeat every ticket. Mention the humans the prompt names; when it names none, mention no one. The office sends the comment to them in chat as a direct message from you, or to every trusted human when it mentions no one. Do not message them yourself.

5. Mark the initiative done in the roadmap, with a link to the `Shipped:` comment. Update the roadmap's risks if the follow-ups change them.
6. Propose nothing: no next milestone, no next initiative, no new ticket (filing one is refused in this round). The `capacity` round proposes the next initiative when the team has capacity (`process/capacity.md`). A follow-up stays in the backlog as it is.
7. Hand back `done`, with the link to the `Shipped:` comment in one journal line.
