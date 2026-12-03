import { defineAdapter } from "@outstaff/core";
import { z } from "zod";
import { createScriptedRuntime } from "./runtime.js";

export { createScriptedRuntime, RUN_USAGE, SCRIPTED_MODEL } from "./runtime.js";
export { createStubChat, stubChat } from "./chat.js";
export { parsePrompt, type ItemContext } from "./prompt.js";
export { SCRIPTS, type Action, type Script } from "./scripts.js";

export const scriptedRuntime = defineAdapter({
  port: "runtime",
  name: "scripted",
  capabilities: ["runtime.usage", "runtime.permissions"],
  options: z.strictObject({}),
  // The script plays the same at every level; the names only tell the levels apart in the office's records.
  models: {
    junior: "scripted-junior",
    mid: "scripted-mid",
    senior: "scripted-senior",
    principal: "scripted-principal",
  },
  secrets: () => [],
  create: (ctx) => createScriptedRuntime({ log: ctx.log }),
});
