import type { ReplayScenario } from "#/pipeline/replay/replay.types.js";
import { answerToAsker } from "./answers.js";
import { ciFailure, otherPrEvents, reviewRound } from "./reviews.js";
import { mergedWhileMerging, stackedMerge, unrelatedConflict } from "./merges.js";
import { peerReview, reReview } from "./peers.js";
import { capacity, chat, docComments, handBacks, idle, silentLoop } from "./office.js";
import { answeredAndAssigned, assignments, backlogUnblocked, ticketComments } from "./tracker.js";

/** About fifty acme events, in the order a day of the team's work would raise them. */
export const ACME_REPLAY: ReplayScenario[] = [
  stackedMerge,
  unrelatedConflict,
  reviewRound,
  assignments,
  ticketComments,
  idle,
  handBacks,
  chat,
  docComments,
  ciFailure,
  otherPrEvents,
  silentLoop,
  answerToAsker,
  answeredAndAssigned,
  peerReview,
  reReview,
  mergedWhileMerging,
  backlogUnblocked,
  capacity,
];
