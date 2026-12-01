import { z } from "zod";
import { itemSchema } from "./entities.js";

/** What `act` can do to an item. */
export const LINK_ACTIONS = ["unblock", "review"] as const;

/** The longest `note` of an `act`. */
export const MAX_NOTE_LENGTH = 2000;

export const actParamsSchema = z.strictObject({
  item: z.string().min(1).describe("The work item's id, as `item` takes it."),
  action: z.enum(LINK_ACTIONS).describe("`unblock` a blocked item, or ask for `review`."),
  by: z
    .string()
    .min(1)
    .describe(
      "The acting party: `dashboard` today, a user's handle once the service has sign-in. The office records it, cut to 100 characters and stripped of control characters and `@`; it proves nothing.",
    ),
  note: z
    .string()
    .min(1)
    .max(MAX_NOTE_LENGTH)
    .optional()
    .describe("Required for `unblock`, optional for `review`; at most 2000 characters."),
});

export const actResultSchema = z.strictObject({ item: itemSchema });
