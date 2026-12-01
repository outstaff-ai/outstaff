import type { LessonCheck } from "@outstaff/protocol";

const KEPT: Record<LessonCheck["kept"], string> = {
  noted: "a note changed in the round",
  nothing: "the agent said there was nothing to keep",
  unanswered: "no note changed, and the agent did not say there was nothing to keep",
};

/** What the round had to learn from: trusted humans' feedback, teammates' feedback, a review the agent ran. */
function sources({ from, teammates, reviewed }: LessonCheck): string[] {
  const humans = from.length === 1 ? "a trusted human" : "trusted humans";
  const peers = teammates?.length === 1 ? "a teammate" : "teammates";
  return [
    ...(from.length ? [`feedback from ${from.join(", ")}, ${humans}`] : []),
    ...(teammates?.length ? [`feedback from ${teammates.join(", ")}, ${peers}`] : []),
    ...(reviewed ? ["a review of a teammate's pull request"] : []),
  ];
}

/** The journal's line about the lesson check of a round with something to learn from. */
export function lessonLine(check: LessonCheck): string {
  const asked = check.refused ? "; the hand-back was refused once to ask for a lesson" : "";
  return `Lesson check: ${sources(check).join("; ")}${asked}; ${KEPT[check.kept]}.`;
}
