import { z } from "zod";
import { CONFIG_CODES } from "./codes.js";
import { customIssue } from "./issues.js";
import { d } from "./schema-meta.js";

export const agentLoopGuardSchema = z
  .strictObject({
    max_runs_per_subject_per_hour: z
      .int()
      .min(1)
      .default(12)
      .meta(
        d(
          "Maximum runs per hour, triggered by agents or automation, of one person on one ticket, pull request or document, counted across the person's work items on it (an item without one counts alone). Humans are never limited.",
        ),
      ),
  })
  .default({ max_runs_per_subject_per_hour: 12 })
  .meta(
    d(
      "Stops agents from triggering each other in endless loops. Limits only runs triggered by agents or automation; humans are never limited.",
    ),
  );

export const usageSchema = z
  .strictObject({
    defer_scheduled_at: z
      .number()
      .min(0)
      .max(1)
      .default(0.85)
      .meta(d("Fraction of the usage limit at which scheduled work is deferred.")),
    pause_automatic_at: z
      .number()
      .min(0)
      .max(1)
      .default(0.95)
      .meta(d("Fraction of the usage limit at which all automatic work pauses.")),
    shared: z
      .array(z.array(z.string().min(1)).min(2))
      .optional()
      .meta(
        d(
          "Groups of people who use one LLM subscription, as lists of handles. A usage report from any member applies to all of them.",
        ),
      ),
  })
  .superRefine((v, ctx) => {
    if (v.defer_scheduled_at > v.pause_automatic_at) {
      ctx.addIssue(
        customIssue(
          CONFIG_CODES.usageThresholdOrder,
          "defer_scheduled_at must not exceed pause_automatic_at.",
          ["defer_scheduled_at"],
        ),
      );
    }
  })
  .default({ defer_scheduled_at: 0.85, pause_automatic_at: 0.95 })
  .meta(d("Thresholds that slow down work as the LLM usage limit approaches."));

export const acknowledgeSchema = z
  .strictObject({
    chat: z
      .boolean()
      .default(true)
      .meta(
        d(
          "React with eyes to a chat message from a trusted person when the agent has seen it. Default on.",
        ),
      ),
    vcs: z
      .boolean()
      .default(true)
      .meta(
        d(
          "React with eyes to each pull request comment the agent is about to answer, when its round starts. Needs a vcs adapter with vcs.reactions. Default on.",
        ),
      ),
  })
  .default({ chat: true, vcs: true })
  .meta(d("The reactions that show people their message or comment was picked up."));

export const feedbackSchema = z
  .strictObject({
    follow_up_round: z
      .boolean()
      .default(true)
      .meta(
        d(
          "Start another round when feedback arrived after the agent was offered its work. Default on.",
        ),
      ),
    from: z
      .enum(["humans", "humans_and_teammates"])
      .default("humans_and_teammates")
      .meta(
        d(
          "Whose review or comment on an agent's pull request, open or merged, wakes its author: humans (trusted humans only) or humans_and_teammates (trusted humans and the team's other agents). Never the author's own comments, a bot's, or an approval with no text; an untrusted person's comment wakes no one either way. Default humans_and_teammates.",
        ),
      ),
  })
  .default({ follow_up_round: true, from: "humans_and_teammates" })
  .meta(d("How agents act on feedback from trusted people beyond the first round."));

export const handBackSchema = z
  .strictObject({
    blocked_notify: z
      .enum(["pm", "agent"])
      .default("pm")
      .meta(
        d(
          "Who tells the requester about blocked work that did not come from chat: agent has the blocked agent tell them itself, in its own direct message; pm leaves it to the team's PM: only when she cannot unblock it is the ticket given to the requester, and her agent sends them the blocked agent's question from the ticket, linked, once; the blocked agent sends nothing. Either way a blocked ticket goes to the PM to unblock when the team has one; this only decides who sends the chat message. Without a PM role the agent always does. Work the office blocked for lost runs (scheduler.lost_runs) is always told by the agent. The office never posts to people. Default pm.",
        ),
      ),
    fallback: z
      .enum(["first_human", "none"])
      .default("first_human")
      .meta(
        d(
          "Who stands in when a ticket has no known requester: the first human in humans with a tracker identity, or none to skip. Default first_human.",
        ),
      ),
  })
  .default({ blocked_notify: "pm", fallback: "first_human" })
  .meta(d("What happens to a ticket when an agent hands its work back."));

export const ticketsSchema = z
  .strictObject({
    prs_per_ticket: z
      .enum(["one", "many"])
      .default("one")
      .meta(
        d(
          "How many pull requests a ticket may have. one: ost pr open refuses a second one for a ticket; many: several are allowed. Either way the ticket moves to done when its last open pull request merges into the default branch. Default one.",
        ),
      ),
  })
  .default({ prs_per_ticket: "one" })
  .meta(d("How tickets and pull requests relate."));

/** Who reviews an agent's pull request, by the author's role, when nobody configured it. */
export const DEFAULT_REVIEW_PEERS: Readonly<Record<string, readonly string[]>> = {
  developer: ["developer", "architect"],
  devops: ["devops", "architect"],
  architect: ["architect", "developer"],
};

/** How many rounds a teammate reviews a pull request without approving it, when nobody configured it. */
export const DEFAULT_REVIEW_MAX_ROUNDS = 3;

export const reviewSchema = z
  .strictObject({
    peers: z
      .record(z.string().min(1), z.array(z.string().min(1)).min(1))
      .default(() => structuredClone(DEFAULT_REVIEW_PEERS) as Record<string, string[]>)
      .meta(
        d(
          "Who reviews an agent's pull request once it is ready for review (opened not as a draft, or a draft marked ready): the author's role mapped to the roles that review it, in order. The office wakes the least busy eligible person of the first role that has one (ties in team order) with a review work item. Eligible means an agent other than the author with a grant on the repository and an identities.vcs. A role with no entry gets no review by role, and {} turns it off (with no paths, peer review is off). Humans' and bots' pull requests are never routed. The office does not request the review on the code host. Default developer: [developer, architect], devops: [devops, architect], architect: [architect, developer].",
        ),
      ),
    paths: z
      .record(z.string().min(1), z.array(z.string().min(1)).min(1))
      .default({})
      .meta(
        d(
          "Who else reviews an agent's pull request, by the files it changes: a glob over the repository's paths (`**` any number of folders, `*` and `?` within one folder, dotfiles included; matched against each changed path, a rename by its old and new path) mapped to the roles that review the files it matches. Each role listed reviews, unlike peers, where the first role with someone eligible does. When the pull request is ready for review, the office wakes the least busy eligible agent of each role whose paths it changes, besides the peer by the author's role, with a review work item that names the matching files and asks for a verdict on those only; a role is asked once however many of its paths match, and not again when it is the role of the peer by the author's role. A later push that first changes a path wakes its roles then. The notice to the human waits until each role asked approved, or reached max_rounds. Eligible as for peers. Default {}: no review by path.",
        ),
      ),
    max_rounds: z
      .int()
      .min(1)
      .default(DEFAULT_REVIEW_MAX_ROUNDS)
      .meta(
        d(
          "How many rounds a teammate agent reviews a pull request without approving it before the human decides: counted per pull request and reviewer, a round being a review that approves, requests changes or has text. After each review that requests changes or only comments, the author's push, reply or comment wakes the reviewer again (re_review); the wake for the last round says so. The review that reaches the cap without an approval tells the human, and the author says in the pull request that the human needs to decide. After it, the author's answers no longer wake a reviewer whose last review only commented; a reviewer whose request for changes still stands is woken whatever the round, since only it can lift it (decision 0045). A trusted human's approval over the reviewer's standing request for changes wakes it too. Default 3.",
        ),
      ),
  })
  .default(() => ({
    peers: structuredClone(DEFAULT_REVIEW_PEERS) as Record<string, string[]>,
    paths: {},
    max_rounds: DEFAULT_REVIEW_MAX_ROUNDS,
  }))
  .meta(d("Peer review of agents' pull requests."));

export const backlogSchema = z
  .strictObject({
    capacity: z
      .boolean()
      .default(true)
      .meta(
        d(
          "Wake the PM (kind capacity) when the team has capacity: an agent that just worked goes idle with nothing ready for it, or the board sweep finds agents idle, and the backlog holds a ticket that can start. The PM moves backlog tickets of approved initiatives (milestone active, or parent ticket out of the backlog) to ready and tells a trusted human afterwards, or, when there are none, proposes a new initiative to a trusted human. At most once per idle stretch: not again until an agent has worked since. Default on.",
        ),
      ),
    repropose_days: z
      .int()
      .min(1)
      .max(365)
      .default(7)
      .meta(
        d(
          "Days an initiative the PM proposed, and a trusted human has not approved, is left out of the next proposals. Default 7.",
        ),
      ),
  })
  .default({ capacity: true, repropose_days: 7 })
  .meta(
    d(
      "What the PM does with the backlog when the team has capacity (decision 0032): start work in approved initiatives, or propose the next one.",
    ),
  );

export const unblockSchema = z
  .strictObject({
    remind_after: z
      .union([z.literal("off"), z.int().min(1).max(30)])
      .default(2)
      .meta(
        d(
          "Working days (Monday to Friday, in UTC) a question may wait on a human before they are reminded of it: a ticket blocked and assigned to a human. The reminder is one short chat message, as the PM (as the agent blocked on it on a team without one), that links the question without restating it; the next one comes after as many working days again, while the ticket still waits on the same human. `off` sends none. Default 2.",
        ),
      ),
  })
  .default({ remind_after: 2 })
  .meta(d("What happens to a question that waits on a human."));

export const reconcileSchema = z
  .strictObject({
    every: z
      .union([z.literal("off"), z.string().regex(/^\d+(\.\d+)?[mh]$/)])
      .default("2h")
      .meta(
        d(
          "How often the office sweeps the open tickets in active, review and blocked for ones whose status or assignee no longer matches what it knows, and wakes the PM with the list when it finds any, and closes the blocked and waiting work items whose ticket or pull request is closed already: minutes (`30m`) or hours (`2h`), fractions allowed, or `off`. Default 2h.",
        ),
      ),
    stale_hours: z
      .number()
      .positive()
      .max(8760)
      .default(48)
      .meta(
        d(
          "Hours a blocked ticket assigned to a human may go without a change in the tracker before the sweep lists it. Default 48.",
        ),
      ),
  })
  .default({ every: "2h", stale_hours: 48 })
  .meta(
    d(
      "The periodic board sweep: the office checks each open ticket against the facts it has (pull requests merged, blockers closed, no work running) and wakes the PM only when one disagrees, with the facts for each.",
    ),
  );
