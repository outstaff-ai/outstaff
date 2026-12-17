import type { ConversationEntry, PullRequestReview, ReviewThread } from "@outstaff/core";
import { describe, expect, it } from "vitest";
import { staleReReview } from "#/pipeline/live/stale-re-review.js";
import type { StaleReReviewDeps } from "#/pipeline/live/stale-re-review.types.js";
import type { WorkItem } from "#/store/types.js";
import type { PrRecord } from "#/workstate/index.js";

const REF = "acme-example/shop#9";
const ROUND_2 = "2026-11-03T10:20:00Z";
const BEFORE = "2026-11-03T10:15:00Z";
const AFTER = "2026-11-03T10:25:00Z";

/** sam's pull request #9, at head `b2` unless told otherwise. */
const pr = (o: Partial<PrRecord> = {}): PrRecord =>
  ({
    ref: { repo: { owner: "acme-example", name: "shop" }, number: 9 },
    headSha: "b2c3d4e5f6",
    state: "open",
    author: { login: "acme-sam[bot]", kind: "agent", person: "sam" },
    ...o,
  }) as PrRecord;

const review = (o: Partial<PullRequestReview>): PullRequestReview => ({
  id: "r",
  author: "acme-alex[bot]",
  state: "changes_requested",
  at: ROUND_2,
  body: "Must fix: 1.",
  commitSha: "b2c3d4e5f6",
  ...o,
});

/** alex's rounds: a request for changes on the old head, then the one on `b2` that answered sam's push and replies. */
const ROUNDS = [
  review({ id: "r1", at: "2026-11-03T09:00:00Z", commitSha: "a1a1a1a1a1" }),
  review({ id: "r2" }),
];

const comment = (author: string, at: string) =>
  ({ id: "c", kind: "comment", author, at, url: "", body: "Fixed." }) as ConversationEntry;

const thread = (author: string, at: string) =>
  ({
    id: "t",
    resolved: false,
    comments: [{ id: "tc", author, kind: "agent", body: "Done.", at }],
  }) as ReviewThread;

/** The check on a code host with these reviews, conversation and threads, and the logs it wrote. */
function check(
  o: {
    reviews?: PullRequestReview[] | (() => never) | (() => Promise<never>);
    timeoutMs?: number;
    conversation?: ConversationEntry[];
    threads?: ReviewThread[];
    record?: PrRecord | undefined;
    noReviewState?: boolean;
  } = {},
) {
  const warned: string[] = [];
  const asked: { since?: string }[] = [];
  const reviews = o.reviews ?? ROUNDS;
  const deps: StaleReReviewDeps = {
    store: {
      getSubject: async (type, ref) =>
        type === "pr" && ref === REF && "record" in o
          ? o.record && { type, ref, data: o.record, updatedAt: "" }
          : { type, ref, data: pr(), updatedAt: "" },
    },
    vcs: {
      ...(o.noReviewState
        ? {}
        : {
            reviewState: async () => ({
              reviews: typeof reviews === "function" ? await reviews() : reviews,
              requestedReviewers: [],
            }),
          }),
      conversation: async (_repo, _n, opts) => {
        asked.push(opts ?? {});
        return (o.conversation ?? []).filter((e) => !opts?.since || e.at >= opts.since);
      },
      reviewThreads: async () => o.threads ?? [],
    },
    agents: new Map([
      ["acme-alex[bot]", "alex"],
      ["acme-sam[bot]", "sam"],
      ["acme-noor[bot]", "noor"],
    ]),
    logger: { warn: (m) => void warned.push(m) },
  };

  return { stale: staleReReview(deps, o.timeoutMs), warned, asked };
}

const item = (o: Partial<WorkItem> = {}) =>
  ({
    id: "w3",
    person: "alex",
    kind: "re_review",
    subject: { type: "pr", ref: REF },
    ...o,
  }) as WorkItem;

const DROPPED =
  "Dropped: nothing new to re-review. alex's latest review (2026-11-03T10:20:00Z) is on the head, b2c3d4e, and since then nothing was pushed, the author did not answer, and no human approved it.";

describe("staleReReview: a queued re-review with nothing new", () => {
  it("is dropped when the reviewer's latest round is on the head and the author said nothing since", async () => {
    const { stale, asked } = check({
      // sam's replies and push that woke round 2 came before it; a teammate's approval does not move it on.
      conversation: [comment("acme-sam[bot]", BEFORE), comment("acme-noor[bot]", AFTER)],
      threads: [thread("acme-sam[bot]", BEFORE), thread("acme-noor[bot]", AFTER)],
    });

    expect(await stale(item())).toBe(DROPPED);
    expect(asked).toEqual([{ since: ROUND_2 }]);
  });

  it("counts only a round: a reply in a thread is a comment-only review without text", async () => {
    const reply = review({ id: "r3", state: "commented", body: " ", at: AFTER, commitSha: "f0" });
    expect(await check({ reviews: [...ROUNDS, reply] }).stale(item())).toBe(DROPPED);

    const commented = review({ id: "r3", state: "commented", body: "No new commits.", at: AFTER });
    expect(await check({ reviews: [...ROUNDS, commented] }).stale(item())).toBe(
      DROPPED.replace(ROUND_2, AFTER),
    );
  });

  it("runs when the pull request moved on since the round", async () => {
    const pushed = check({ record: pr({ headSha: "c3d4e5f6a7" }) });
    expect(await pushed.stale(item())).toBeUndefined();

    const replied = check({ threads: [thread("acme-sam[bot]", AFTER)] });
    expect(await replied.stale(item())).toBeUndefined();

    // The threads come from GraphQL, which names an App without the "[bot]" REST gives it.
    const graphql = check({ threads: [thread("acme-sam", AFTER)] });
    expect(await graphql.stale(item())).toBeUndefined();

    // A reply in a thread is a comment-only review of the author's own on the code host.
    const ownReview = review({
      id: "s1",
      author: "acme-sam[bot]",
      state: "commented",
      body: "",
      at: AFTER,
    });

    expect(await check({ reviews: [...ROUNDS, ownReview] }).stale(item())).toBeUndefined();

    const commented = check({ conversation: [comment("ACME-SAM[bot]", AFTER)] });
    expect(await commented.stale(item())).toBeUndefined();

    const human = review({ id: "h1", author: "ada-admin", state: "approved", at: AFTER });
    expect(await check({ reviews: [...ROUNDS, human] }).stale(item())).toBeUndefined();

    // An approval before the round was answered by it.
    const earlier = review({ id: "h0", author: "ada-admin", state: "approved", at: BEFORE });
    expect(await check({ reviews: [earlier, ...ROUNDS] }).stale(item())).toBe(DROPPED);

    const unknownCommit = check({ reviews: [(({ commitSha: _sha, ...r }) => r)(review({}))] });
    expect(await unknownCommit.stale(item())).toBeUndefined();
  });

  it("runs when the reviewer has no round on it yet", async () => {
    expect(await check().stale(item({ person: "noor" }))).toBeUndefined();
  });

  it("leaves other work, other subjects and pull requests that are not open alone", async () => {
    const { stale } = check();
    expect(await stale(item({ kind: "review" }))).toBeUndefined();
    expect(await stale(item({ subject: { type: "ticket", ref: "ACME-9" } }))).toBeUndefined();
    expect(await stale(item({ subject: null }))).toBeUndefined();
    // A follow-up round with an answer to the reviewer's question resumes the session it asked from.
    expect(await stale(item({ sessionId: "sess-1" }))).toBeUndefined();
    expect(await check({ record: pr({ state: "merged" }) }).stale(item())).toBeUndefined();
    expect(await check({ record: undefined }).stale(item())).toBeUndefined();
  });

  it("runs on a code host that cannot list reviews, or cannot be read now", async () => {
    expect(await check({ noReviewState: true }).stale(item())).toBeUndefined();

    const down = check({
      reviews: () => {
        throw new Error("host down");
      },
    });

    expect(await down.stale(item())).toBeUndefined();
    expect(down.warned).toEqual([
      "could not read the reviews of a pull request; the re-review runs",
    ]);

    // The scheduler holds its queue while the check runs: a host that does not answer in time lets it run.
    const slow = check({ reviews: () => new Promise<never>(() => {}), timeoutMs: 5 });
    expect(await slow.stale(item())).toBeUndefined();
    expect(slow.warned).toEqual([
      "could not read the reviews of a pull request; the re-review runs",
    ]);
  });
});
