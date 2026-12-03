import type { CAPABILITIES } from "./capabilities.js";
import type { LEVELS } from "./levels.js";

export type Capability = (typeof CAPABILITIES)[number];

export type Level = (typeof LEVELS)[number];

/** A runtime adapter's model for each level it maps, as that runtime names its models. A level left out is unmapped. */
export type LevelModels = Partial<Record<Level, string>>;
