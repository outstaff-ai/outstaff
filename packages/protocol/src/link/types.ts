import type { z } from "zod";
import type {
  itemSchema,
  itemSummarySchema,
  linkRoleSchema,
  personSchema,
  scheduledBySchema,
} from "./entities.js";
import type { traceSchema } from "./trace.js";
import type { PERIOD_GROUPS, periodTotalsSchema } from "./usage.js";
import type { healthCheckSchema, healthSchema } from "./health.js";
import type { HUMAN_WAIT_KINDS, humanWaitSchema } from "./human-waits.js";
import type {
  LINK_ERROR_CODES,
  linkMessageSchema,
  requestSchema,
  RESULT_SCHEMAS,
  responseSchema,
} from "./schemas.js";

export type LinkMessage = z.infer<typeof linkMessageSchema>;
export type LinkMessageType = LinkMessage["type"];
export type LinkPayloadOf<T extends LinkMessageType> = Extract<LinkMessage, { type: T }>["payload"];
export type LinkRequest = z.infer<typeof requestSchema>;
export type LinkMethod = LinkRequest["method"];
export type LinkResponse = z.infer<typeof responseSchema>;
export type LinkResultOf<M extends LinkMethod> = z.infer<(typeof RESULT_SCHEMAS)[M]>;
export type LinkErrorCode = (typeof LINK_ERROR_CODES)[number];
export type LinkPerson = z.infer<typeof personSchema>;
export type LinkRole = z.infer<typeof linkRoleSchema>;
export type LinkTrace = z.infer<typeof traceSchema>;
export type LinkItem = z.infer<typeof itemSchema>;
export type ScheduledBy = z.infer<typeof scheduledBySchema>;
export type LinkItemSummary = z.infer<typeof itemSummarySchema>;
export type LinkHealth = z.infer<typeof healthSchema>;
export type LinkHealthCheck = z.infer<typeof healthCheckSchema>;
export type LinkHumanWait = z.infer<typeof humanWaitSchema>;
export type HumanWaitKind = (typeof HUMAN_WAIT_KINDS)[number];
export type LinkSource = LinkTrace["event"]["source"];
export type PeriodGroup = (typeof PERIOD_GROUPS)[number];
export type PeriodTotals = z.infer<typeof periodTotalsSchema>;

export interface LinkMessageMeta {
  from: "office" | "service" | "both";
  summary: string;
}
