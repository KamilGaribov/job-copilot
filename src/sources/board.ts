import type { AtsSource, Company } from "@config/companies";
import { SOURCE_SETTINGS } from "@config/sources";
import type { HttpClient } from "./http";
import type { ParseResult, SourceAdapter, SourceRun, TargetReport } from "./types";

export interface BoardSourceOptions {
  source: AtsSource;
  companies: readonly Company[];
  url: (token: string) => string;
  parse: (body: unknown, company: Company) => ParseResult;
}

/**
 * Greenhouse, Lever and Ashby work the same way: one public JSON endpoint per company
 * board. Boards are fetched one after another (same host), and a failing board is
 * reported without stopping the others.
 */
export function createBoardSource({ source, companies, url, parse }: BoardSourceOptions): SourceAdapter {
  const settings = SOURCE_SETTINGS[source];
  return {
    source,
    async fetchJobs(http: HttpClient): Promise<SourceRun> {
      const run: SourceRun = { source, jobs: [], targets: [] };
      for (const company of companies) {
        const report: TargetReport = { target: company.token, jobs: 0, invalid: 0, fromCache: false, error: null };
        try {
          const { body, fromCache } = await http.getJson(url(company.token), {
            cacheKey: `${source}/${company.token}`,
            ttlMs: settings.cacheTtlMs,
            minRefetchMs: settings.minRefetchMs,
          });
          const result = parse(body, company);
          run.jobs.push(...result.jobs);
          Object.assign(report, { jobs: result.jobs.length, invalid: result.invalid.length, fromCache });
        } catch (error) {
          report.error = error instanceof Error ? error.message : String(error);
        }
        run.targets.push(report);
      }
      return run;
    },
  };
}
