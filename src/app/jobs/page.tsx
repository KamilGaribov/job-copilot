import Form from "next/form";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { MAX_POSTING_AGE_DAYS } from "@config/filters";
import { INGEST_SOURCES, SOURCE_LABELS } from "@config/sources";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { getDb } from "@/db/client";
import {
  JOB_LIST_VIEWS,
  JOB_SORTS,
  listJobs,
  OPENED_FILTERS,
  VERDICT_FILTERS,
  type JobListItem,
  type JobListQuery,
} from "@/db/queries/jobs";
import type { JobSource } from "@/db/schema";
import { HOURS_FITS, type HoursFit } from "@/schemas/job";
import {
  formatAge,
  formatOpened,
  formatStatedPay,
  formatUsdPerHour,
  HOURS_HINTS,
  HOURS_LABELS,
  postingLinkLabel,
  STATUS_LABELS,
  statusVariant,
  VERDICT_LABELS,
  verdictVariant,
} from "./format";
import { PostingLink } from "./posting-link";

const PAGE_SIZE = 50;
const SOURCES: readonly JobSource[] = [...INGEST_SOURCES, "manual"];
const VIEW_LABELS = { passed: "Passed filters", filtered: "Filtered out", all: "All" } as const;
const VERDICT_FILTER_LABELS = { ...VERDICT_LABELS, unscored: "Not scored yet" } as const;
const OPENED_LABELS = { not_opened: "Not opened", opened: "Opened" } as const;
const SORT_LABELS = { match: "Best match", newest: "Newest" } as const;

type SearchParams = Record<string, string | string[] | undefined>;

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);
const oneOf = <T extends string>(values: readonly T[], value: string | undefined): T | null =>
  value !== undefined && (values as readonly string[]).includes(value) ? (value as T) : null;

/** URL → query. Anything unknown falls back to the default instead of failing. */
function parseQuery(params: SearchParams): JobListQuery {
  const page = Number(first(params.page));
  return {
    view: oneOf(JOB_LIST_VIEWS, first(params.view)) ?? "passed",
    source: oneOf(SOURCES, first(params.source)),
    hours: oneOf(HOURS_FITS, first(params.hours)),
    verdict: oneOf(VERDICT_FILTERS, first(params.verdict)),
    opened: oneOf(OPENED_FILTERS, first(params.opened)),
    sort: oneOf(JOB_SORTS, first(params.sort)) ?? "match",
    aiOnly: first(params.ai) === "1",
    search: first(params.q)?.trim().slice(0, 100) || null,
    maxAgeDays: MAX_POSTING_AGE_DAYS,
    page: Number.isInteger(page) && page > 0 ? page : 1,
    pageSize: PAGE_SIZE,
  };
}

function pageHref(query: JobListQuery, page: number): string {
  const params = new URLSearchParams();
  if (query.view !== "passed") params.set("view", query.view);
  if (query.source) params.set("source", query.source);
  if (query.hours) params.set("hours", query.hours);
  if (query.verdict) params.set("verdict", query.verdict);
  if (query.opened) params.set("opened", query.opened);
  if (query.sort !== "match") params.set("sort", query.sort);
  if (query.aiOnly) params.set("ai", "1");
  if (query.search) params.set("q", query.search);
  if (page > 1) params.set("page", String(page));
  const text = params.toString();
  return text ? `/jobs?${text}` : "/jobs";
}

export default function JobsPage(props: PageProps<"/jobs">) {
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Jobs</h1>
          <p className="text-sm text-muted-foreground">
            Remote postings from the last {MAX_POSTING_AGE_DAYS} days that passed the hard filters, best match first: scored
            jobs by score, then unscored ones by how close they are to your CV. Open a job for the reasons behind its score.
          </p>
        </div>
        <Link href="/jobs/new" className={buttonVariants({ variant: "outline" })}>
          Paste a job
        </Link>
      </div>
      <Suspense fallback={<p className="text-sm text-muted-foreground">Loading jobs…</p>}>
        <JobsList searchParams={props.searchParams} />
      </Suspense>
    </div>
  );
}

async function JobsList({ searchParams }: { searchParams: Promise<SearchParams> }) {
  await connection();
  const query = parseQuery(await searchParams);
  const { rows, total } = await listJobs(getDb(), query);
  const pages = Math.max(1, Math.ceil(total / query.pageSize));

  return (
    <>
      <FilterBar query={query} />
      <Card>
        <CardContent className="flex flex-col gap-4">
          <p className="text-sm text-muted-foreground">
            {total.toLocaleString("en-US")} job{total === 1 ? "" : "s"}
            {pages > 1 && ` · page ${query.page} of ${pages}`}
          </p>
          {rows.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              Nothing here yet. Run <code>pnpm ingest</code> and <code>pnpm process</code>, or loosen the filters.
            </p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-20">Score</TableHead>
                  <TableHead className="w-[40%]">Job</TableHead>
                  <TableHead>Location</TableHead>
                  <TableHead>Hours</TableHead>
                  <TableHead>Pay</TableHead>
                  <TableHead className="text-right">Age</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((job) => (
                  <JobRow key={job.id} job={job} />
                ))}
              </TableBody>
            </Table>
          )}
          {pages > 1 && (
            <div className="flex items-center justify-between">
              {query.page > 1 ? <Link href={pageHref(query, query.page - 1)}>← Previous</Link> : <span />}
              {query.page < pages ? <Link href={pageHref(query, query.page + 1)}>Next →</Link> : <span />}
            </div>
          )}
        </CardContent>
      </Card>
      <p className="text-xs text-muted-foreground">
        Each job links to the posting at its source, and the source is named next to the link, as the providers&apos;
        terms ask. Applying always happens there, by you. Opening a posting from here marks it as opened.
      </p>
    </>
  );
}

function FilterBar({ query }: { query: JobListQuery }) {
  const select = "h-8 rounded-lg border border-input bg-transparent px-2 text-sm";
  return (
    <Form action="/jobs" className="flex flex-wrap items-center gap-3">
      <select name="view" defaultValue={query.view} className={select} aria-label="Filter result">
        {JOB_LIST_VIEWS.map((view) => (
          <option key={view} value={view}>
            {VIEW_LABELS[view]}
          </option>
        ))}
      </select>
      <select name="hours" defaultValue={query.hours ?? ""} className={select} aria-label="Working hours">
        <option value="">Any hours</option>
        {HOURS_FITS.map((fit) => (
          <option key={fit} value={fit}>
            {HOURS_LABELS[fit]}
          </option>
        ))}
      </select>
      <select name="verdict" defaultValue={query.verdict ?? ""} className={select} aria-label="Verdict">
        <option value="">Any verdict</option>
        {VERDICT_FILTERS.map((verdict) => (
          <option key={verdict} value={verdict}>
            {VERDICT_FILTER_LABELS[verdict]}
          </option>
        ))}
      </select>
      <select name="opened" defaultValue={query.opened ?? ""} className={select} aria-label="Opened">
        <option value="">Opened or not</option>
        {OPENED_FILTERS.map((opened) => (
          <option key={opened} value={opened}>
            {OPENED_LABELS[opened]}
          </option>
        ))}
      </select>
      <select name="source" defaultValue={query.source ?? ""} className={select} aria-label="Source">
        <option value="">All sources</option>
        {SOURCES.map((source) => (
          <option key={source} value={source}>
            {SOURCE_LABELS[source]}
          </option>
        ))}
      </select>
      <label className="flex items-center gap-1.5 text-sm">
        <input type="checkbox" name="ai" value="1" defaultChecked={query.aiOnly} />
        AI roles
      </label>
      <Input name="q" defaultValue={query.search ?? ""} placeholder="Title or company" className="h-8 w-48" />
      <select name="sort" defaultValue={query.sort} className={select} aria-label="Sort">
        {JOB_SORTS.map((sort) => (
          <option key={sort} value={sort}>
            {SORT_LABELS[sort]}
          </option>
        ))}
      </select>
      <Button type="submit" size="sm">
        Apply
      </Button>
      <Link href="/jobs" className="text-sm text-muted-foreground hover:text-foreground">
        Reset
      </Link>
    </Form>
  );
}

const hoursVariant = (fit: HoursFit | null) =>
  fit === "flexible" ? "default" : fit === "out_of_window" ? "destructive" : fit === "in_window" ? "secondary" : "outline";

function JobRow({ job }: { job: JobListItem }) {
  const pay = formatStatedPay(job);
  const usd = job.salaryCurrency === "USD" && job.salaryPeriod === "hour" ? null : formatUsdPerHour(job.salaryUsdHourlyMin, job.salaryUsdHourlyMax);
  const notes = [...job.normalizeWarnings, ...job.filterWarnings];

  return (
    <TableRow className={job.openedAt ? "align-top opacity-70" : "align-top"}>
      <TableCell>
        {job.score !== null && job.verdict ? (
          <div className="flex flex-col items-start gap-1" title={job.scoreStale ? "The posting changed after this score." : undefined}>
            <span className="text-lg font-semibold tabular-nums">
              {job.score}
              {job.scoreStale && <span className="text-xs text-muted-foreground">*</span>}
            </span>
            <Badge variant={verdictVariant(job.verdict)}>{VERDICT_LABELS[job.verdict]}</Badge>
          </div>
        ) : (
          <Muted>—</Muted>
        )}
      </TableCell>
      <TableCell className="whitespace-normal">
        <div className="flex flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <Link href={`/jobs/${job.id}`} className="font-medium hover:underline">
              {job.title}
            </Link>
            {job.aiRelated && <Badge variant="secondary">AI</Badge>}
            {job.seniority !== "unknown" && <Badge variant="outline">{job.seniority}</Badge>}
            {/* An opened posting already shows "✓ Opened" (= applied); other statuses get a badge. */}
            {job.applicationStatus && !(job.applicationStatus === "applied" && job.openedAt) && (
              <Badge variant={statusVariant(job.applicationStatus)}>{STATUS_LABELS[job.applicationStatus]}</Badge>
            )}
            {job.mentionsCoverLetter && (
              <Badge variant="outline" title="The posting mentions a cover letter, a motivation letter or a 'why us' answer.">
                letter
              </Badge>
            )}
          </div>
          <p className="text-sm text-muted-foreground">
            {job.company ?? "Company not named"}
            {job.employmentType && job.employmentType !== "unknown" && ` · ${job.employmentType.replace("_", " ")}`}
          </p>
          {job.url ? (
            <PostingLink
              jobId={job.id}
              label={postingLinkLabel(job.source, SOURCE_LABELS[job.source])}
              openedLabel={formatOpened(job.openedAt)}
            />
          ) : (
            <p className="text-sm text-muted-foreground">via {SOURCE_LABELS[job.source]}</p>
          )}
          {job.summary && <p className="text-sm">{job.summary}</p>}
          {job.mustHaveSkills.length > 0 && (
            <p className="text-xs text-muted-foreground">{job.mustHaveSkills.slice(0, 8).join(" · ")}</p>
          )}
          {job.hardFilterPassed === false && (
            <ul className="text-xs text-destructive">
              {job.hardFilterReasons.map((reason) => (
                <li key={reason}>✗ {reason}</li>
              ))}
            </ul>
          )}
          {notes.length > 0 && (
            <ul className="text-xs text-amber-700 dark:text-amber-400">
              {notes.map((note) => (
                <li key={note}>! {note}</li>
              ))}
            </ul>
          )}
        </div>
      </TableCell>
      <TableCell className="whitespace-normal text-sm">{job.locationRestrictions ?? <Muted>Not stated</Muted>}</TableCell>
      <TableCell className="whitespace-normal">
        <div className="flex flex-col gap-1">
          {job.hoursFit && (
            <Badge variant={hoursVariant(job.hoursFit)} title={HOURS_HINTS[job.hoursFit]}>
              {HOURS_LABELS[job.hoursFit]}
            </Badge>
          )}
          {job.timezoneConstraint && <span className="text-xs text-muted-foreground">{job.timezoneConstraint}</span>}
        </div>
      </TableCell>
      <TableCell className="whitespace-normal text-sm">
        {pay ? (
          <div className="flex flex-col">
            <span>{pay}</span>
            {usd && <span className="text-xs text-muted-foreground">{usd}</span>}
          </div>
        ) : (
          <Muted>Not stated</Muted>
        )}
      </TableCell>
      <TableCell className="text-right text-sm text-muted-foreground">{formatAge(job.ageDays)}</TableCell>
    </TableRow>
  );
}

function Muted({ children }: { children: React.ReactNode }) {
  return <span className="text-muted-foreground">{children}</span>;
}
