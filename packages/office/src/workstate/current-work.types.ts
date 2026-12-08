import type { CanonicalStatus } from "@outstaff/core";
import type { CiState, PrRecord } from "./types.js";

export interface CurrentWork {
  person: string;
  tickets: {
    key: string;
    title: string;
    status?: CanonicalStatus;
    prs: string[];
  }[];
  prs: {
    ref: string;
    number: number;
    title: string;
    url?: string;
    state: PrRecord["state"];
    draft: boolean;
    ci: CiState;
    mergeable: PrRecord["mergeable"];
    unresolvedThreads: number;
    review?: string;
    ticket?: string;
    stackedOn?: string;
  }[];
}
