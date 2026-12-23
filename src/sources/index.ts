import type { IngestSource } from "@config/sources";
import { createAshbySource } from "./ashby";
import { createGreenhouseSource } from "./greenhouse";
import { createHnSource } from "./hn";
import { createLeverSource } from "./lever";
import { createRemotiveSource } from "./remotive";
import type { SourceAdapter } from "./types";

/**
 * All sources, in priority order: when two sources carry the same posting, the first
 * one ingested is kept as the original. Company boards come first because they hold
 * the most structured data.
 */
export function createSources(): Record<IngestSource, SourceAdapter> {
  return {
    greenhouse: createGreenhouseSource(),
    lever: createLeverSource(),
    ashby: createAshbySource(),
    remotive: createRemotiveSource(),
    hn: createHnSource(),
  };
}

export { createFileCache, createHttpClient, SourceHttpError, type HttpClient } from "./http";
export type { RawJob, SourceAdapter, SourceRun, TargetReport } from "./types";
