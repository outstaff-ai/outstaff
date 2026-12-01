/** What linked a pull request to a ticket. */
export type TicketSource = "branch" | "title" | "closing keyword" | "ticket_link";

export type TicketCandidate = { key: string; source: TicketSource };
