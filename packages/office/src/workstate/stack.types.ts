/** A pull request a blocked ticket can stack on: its blocker's, open for review. What `ticket.unblocked` carries. */
export interface StackBase {
  ticket: string;
  pr: string;
  number: number;
  title: string;
  branch: string;
  url?: string | undefined;
}
