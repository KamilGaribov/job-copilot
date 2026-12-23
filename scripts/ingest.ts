/**
 * Fetch postings from every source and store new or changed ones in jobs_raw.
 *   pnpm ingest                      all sources, cached responses reused within their TTL
 *   pnpm ingest --source lever,hn    only some sources
 *   pnpm ingest --fresh              ignore the cache TTL (provider limits still apply)
 *   pnpm ingest --dry-run            fetch and plan, write nothing (also checks config/companies.ts)
 *   pnpm ingest --verbose            one line per board, not only failures
 */
import { parseArgs } from "node:util";
import { INGEST_SOURCES, type IngestSource } from "@config/sources";
import { closeDb, getDb } from "@/db/client";
import { getEnv } from "@/env";
import { ingestJobs } from "@/pipeline/ingest";
import { createFileCache, createHttpClient, createSources, type SourceRun } from "@/sources";

const { values } = parseArgs({
  options: {
    source: { type: "string" },
    fresh: { type: "boolean", default: false },
    "dry-run": { type: "boolean", default: false },
    verbose: { type: "boolean", default: false },
  },
});

function selectedSources(): IngestSource[] {
  if (!values.source) return [...INGEST_SOURCES];
  const requested = values.source.split(",").map((name) => name.trim());
  const unknown = requested.filter((name) => !(INGEST_SOURCES as readonly string[]).includes(name));
  if (unknown.length > 0) {
    console.error(`Unknown source(s): ${unknown.join(", ")}. Choose from: ${INGEST_SOURCES.join(", ")}.`);
    process.exit(1);
  }
  // Keep the priority order from createSources(), whatever order was typed.
  return INGEST_SOURCES.filter((name) => requested.includes(name));
}

const number = (value: number) => value.toLocaleString("en-US");

function report(run: SourceRun): void {
  const failed = run.targets.filter((target) => target.error);
  const cached = run.targets.filter((target) => target.fromCache).length;
  const invalid = run.targets.reduce((sum, target) => sum + target.invalid, 0);
  console.log(
    `${run.source.padEnd(11)} ${number(run.jobs.length).padStart(6)} jobs from ${run.targets.length} target(s)` +
      (cached ? `, ${cached} from cache` : "") +
      (invalid ? `, ${invalid} invalid item(s) skipped` : "") +
      (failed.length ? `, ${failed.length} FAILED` : ""),
  );
  for (const target of run.targets) {
    if (target.error) console.log(`  ! ${target.target}: ${target.error}`);
    else if (values.verbose || target.jobs === 0 || target.invalid > 0) {
      const notes = [target.fromCache ? "cached" : null, target.invalid ? `${target.invalid} invalid` : null]
        .filter(Boolean)
        .join(", ");
      console.log(`  - ${target.target}: ${target.jobs} job(s)${notes ? ` (${notes})` : ""}`);
    }
  }
}

const started = Date.now();
const sources = createSources({ himalayasApiKey: getEnv().HIMALAYAS_API_KEY });
const http = createHttpClient({ cache: createFileCache(), fresh: values.fresh });
const names = selectedSources();
console.log(`Ingest: ${names.join(", ")}${values.fresh ? " (fresh)" : ""}${values["dry-run"] ? " (dry run)" : ""}\n`);

try {
  // Sources live on different hosts, so they run in parallel; each one is sequential inside.
  const runs = await Promise.all(names.map((name) => sources[name].fetchJobs(http)));
  runs.forEach(report);

  const jobs = runs.flatMap((run) => run.jobs);
  const allFailed = runs.every((run) => run.targets.every((target) => target.error));
  const counts = await ingestJobs(getDb(), jobs, { dryRun: values["dry-run"] });

  console.log(
    `\n${values["dry-run"] ? "Would store" : "Stored"}: ${number(counts.inserted)} new, ` +
      `${number(counts.duplicates)} duplicate(s), ${number(counts.updated)} changed, ` +
      `${number(counts.unchanged)} unchanged` +
      (counts.repeated ? `, ${number(counts.repeated)} repeated in this run` : "") +
      `. ${((Date.now() - started) / 1000).toFixed(1)} s.`,
  );
  if (allFailed) process.exitCode = 1;
} catch (error) {
  console.error(error instanceof Error ? `${error.name}: ${error.message}` : error);
  process.exitCode = 1;
} finally {
  await closeDb();
}
