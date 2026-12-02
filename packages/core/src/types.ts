import type { CAPABILITIES } from "./capabilities.js";
import type { LEVELS } from "./levels.js";

export type Capability = (typeof CAPABILITIES)[number];

export type Level = (typeof LEVELS)[number];
