import type { IngestSource } from "@config/sources";
import type { JobSource } from "@/db/schema";
import type { HttpClient } from "./http";

/**
 * One posting as a source delivers it, mapped to common fields but not yet interpreted.
 * Deciding what it means (seniority, remote policy, pay) is the LLM's job in Milestone 4.
 */
export interface RawJob {
  source: JobSource;
  /** The source's own id: unique per source, stable across runs. */
  externalId: string;
  url: string | null;
  title: string | null;
  company: string | null;
  location: string | null;
  postedAt: Date | null;
  /** Plain text. Source HTML is converted here so nothing downstream ever renders it. */
  description: string;
  /**
   * Facts the source states in its own fields, labelled for a human reader
   * ("Workplace type": "remote", "Compensation": "$150K – $180K"). Passed to the
   * normalizer as extra context: often more reliable than the prose.
   */
  sourceFields: Record<string, string>;
  /** The untouched item from the API, kept for audits and re-parsing. */
  payload: unknown;
}

/** An item the parser skipped because it did not match the expected shape. */
export interface ParseIssue {
  externalId: string | null;
  message: string;
}

export interface ParseResult {
  jobs: RawJob[];
  invalid: ParseIssue[];
}

/** What happened for one request target: a company board, the Remotive feed, the HN thread. */
export interface TargetReport {
  target: string;
  jobs: number;
  invalid: number;
  fromCache: boolean;
  /** Set when the target failed; the rest of the source still runs. */
  error: string | null;
}

export interface SourceRun {
  source: IngestSource;
  jobs: RawJob[];
  targets: TargetReport[];
}

/** Every source has the same shape, so the ingest script can treat them alike. */
export interface SourceAdapter {
  readonly source: IngestSource;
  fetchJobs(http: HttpClient): Promise<SourceRun>;
}
