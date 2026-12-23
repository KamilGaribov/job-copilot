import type { IngestSource } from "@config/sources";
import { createAshbySource } from "./ashby";
import { createDjinniSource } from "./djinni";
import { createGreenhouseSource } from "./greenhouse";
import { createHimalayasSource } from "./himalayas";
import { createHnSource } from "./hn";
import { createJobicySource } from "./jobicy";
import { createLeverSource } from "./lever";
import { createRemoteOkSource } from "./remoteok";
import { createRemotiveSource } from "./remotive";
import type { SourceAdapter } from "./types";
import { createWwrSource } from "./weworkremotely";

export interface SourceOptions {
  /** Optional free key: higher Himalayas rate limits. The API works without one. */
  himalayasApiKey?: string;
}

/** All sources. Ingest runs them in the priority order of INGEST_SOURCES (config/sources.ts). */
export function createSources(options: SourceOptions = {}): Record<IngestSource, SourceAdapter> {
  return {
    greenhouse: createGreenhouseSource(),
    lever: createLeverSource(),
    ashby: createAshbySource(),
    himalayas: createHimalayasSource({ apiKey: options.himalayasApiKey }),
    remotive: createRemotiveSource(),
    remoteok: createRemoteOkSource(),
    jobicy: createJobicySource(),
    weworkremotely: createWwrSource(),
    djinni: createDjinniSource(),
    hn: createHnSource(),
  };
}

export { createFileCache, createHttpClient, SourceHttpError, type HttpClient } from "./http";
export type { RawJob, SourceAdapter, SourceRun, TargetReport } from "./types";
