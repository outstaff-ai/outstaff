import type { Action } from "./scripts.js";

/**
 * `ost handback`. In a round with something to learn from (a trusted human's or a teammate's feedback, or a review the
 * agent ran), a hand-back with no note changed is refused once for a lesson: the agent keeps `lesson` when the round taught one and hands back again, else hands back again
 * saying there is nothing to keep.
 */
export async function* handBack(
  input: Record<string, unknown>,
  lesson?: string,
): AsyncGenerator<Action, void, string> {
  try {
    yield { type: "tool", tool: "handback", input };
  } catch (e) {
    if (!/--nothing-to-keep/.test(String(e))) {
      throw e;
    }

    if (lesson) {
      yield { type: "tool", tool: "note_add", input: { text: lesson } };
    }

    yield {
      type: "tool",
      tool: "handback",
      input: lesson ? input : { ...input, nothingToKeep: true },
    };
  }
}
