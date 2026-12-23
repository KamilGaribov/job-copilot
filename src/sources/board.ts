import type { AtsSource, Company } from "@config/companies";
import { SOURCE_SETTINGS, type IngestSource } from "@config/sources";
import type { GetJsonOptions, HttpClient } from "./http";
import type { ParseResult, RawJob, SourceAdapter, SourceRun, TargetReport } from "./types";

export interface TargetResult {
  jobs: RawJob[];
  invalid: number;
  fromCache: boolean;
}

/**
 * Run one source over several targets (company boards, search queries, feed categories),
 * one after another. A failing target is reported and the others still run. Searches
 * overlap, so a posting already collected in this run is not added twice.
 */
export async function runTargets<T>(
  source: IngestSource,
  targets: readonly T[],
  nameOf: (target: T) => string,
  fetchTarget: (target: T) => Promise<TargetResult>,
): Promise<SourceRun> {
  const run: SourceRun = { source, jobs: [], targets: [] };
  const seen = new Set<string>();
  for (const target of targets) {
    const report: TargetReport = { target: nameOf(target), jobs: 0, invalid: 0, fromCache: false, error: null };
    try {
      const result = await fetchTarget(target);
      // Feeds can list a job twice, and paged searches shift items between pages.
      const fresh = result.jobs.filter((job) => !seen.has(job.externalId) && seen.add(job.externalId));
      run.jobs.push(...fresh);
      Object.assign(report, { jobs: fresh.length, invalid: result.invalid, fromCache: result.fromCache });
    } catch (error) {
      report.error = error instanceof Error ? error.message : String(error);
    }
    run.targets.push(report);
  }
  return run;
}

/** The cache and politeness options configured for a source. */
export function requestOptions(source: IngestSource, cacheKey: string, headers?: Record<string, string>): GetJsonOptions {
  const settings = SOURCE_SETTINGS[source];
  return { cacheKey, ttlMs: settings.cacheTtlMs, minRefetchMs: settings.minRefetchMs, headers };
}

export interface BoardSourceOptions {
  source: AtsSource;
  companies: readonly Company[];
  url: (token: string) => string;
  parse: (body: unknown, company: Company) => ParseResult;
}

/**
 * Greenhouse, Lever and Ashby work the same way: one public JSON endpoint per company
 * board, fetched one after another (same host).
 */
export function createBoardSource({ source, companies, url, parse }: BoardSourceOptions): SourceAdapter {
  return {
    source,
    fetchJobs: (http: HttpClient) =>
      runTargets(source, companies, (company) => company.token, async (company) => {
        const { body, fromCache } = await http.getJson(url(company.token), requestOptions(source, `${source}/${company.token}`));
        const result = parse(body, company);
        return { jobs: result.jobs, invalid: result.invalid.length, fromCache };
      }),
  };
}
