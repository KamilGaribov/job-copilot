import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { MAX_POSTING_AGE_DAYS } from "@config/filters";
import { LLM_TASKS, resolveTaskModel } from "@config/models";
import { SOURCE_LABELS } from "@config/sources";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { getDb } from "@/db/client";
import { APPLICATION_STATUSES, getTrackerCounts } from "@/db/queries/applications";
import { getCostTotals } from "@/db/queries/costs";
import { getJobCounts } from "@/db/queries/jobs";
import { getSourceSummary } from "@/db/queries/jobs-raw";
import { getSystemStatus } from "@/db/queries/system";
import { STATUS_LABELS } from "./jobs/format";

export default function DashboardPage() {
  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Dashboard</h1>
        <p className="text-sm text-muted-foreground">Today&apos;s new matches, applications, spend and pipeline counts.</p>
      </div>
      <Suspense fallback={<LoadingCard title="Today" />}>
        <TodayStrip />
      </Suspense>
      <div className="grid gap-6 md:grid-cols-2">
        <Suspense fallback={<LoadingCard title="Jobs" />}>
          <JobsCard />
        </Suspense>
        <Suspense fallback={<LoadingCard title="Tracker" />}>
          <TrackerCard />
        </Suspense>
        <Suspense fallback={<LoadingCard title="System status" />}>
          <SystemStatusCard />
        </Suspense>
        <Suspense fallback={<LoadingCard title="Model routing" />}>
          <ModelRoutingCard />
        </Suspense>
        <Suspense fallback={<LoadingCard title="Job sources" />}>
          <SourcesCard />
        </Suspense>
      </div>
    </div>
  );
}

function LoadingCard({ title }: { title: string }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        <CardDescription>Loading…</CardDescription>
      </CardHeader>
    </Card>
  );
}

/** The three numbers to check each morning: new strong matches, follow-ups due, spend this week. */
async function TodayStrip() {
  await connection();
  const db = getDb();
  // A database outage is shown by the status card below; here it just hides the numbers.
  const [counts, tracker, costs] = await Promise.all([
    getJobCounts(db, MAX_POSTING_AGE_DAYS).catch(() => null),
    getTrackerCounts(db).catch(() => null),
    getCostTotals(db).catch(() => null),
  ]);
  const tiles = [
    { label: "Strong matches scored today", value: counts?.strongToday ?? "—", href: "/jobs?verdict=strong" },
    { label: "Follow-ups due", value: tracker?.followUpsDue ?? "—", href: "/tracker" },
    { label: "Spend this week", value: costs ? `$${costs.weekUsd.toFixed(2)}` : "—", href: "/costs" },
  ];
  return (
    <div className="grid gap-4 sm:grid-cols-3">
      {tiles.map((tile) => (
        <Link key={tile.label} href={tile.href} className="rounded-xl border p-4 transition-colors hover:bg-muted/50">
          <p className="text-sm text-muted-foreground">{tile.label}</p>
          <p className="text-2xl font-semibold tabular-nums">{tile.value}</p>
        </Link>
      ))}
    </div>
  );
}

async function SystemStatusCard() {
  // Defer to request time: the DB must never be queried during `next build`.
  await connection();
  const status = await getSystemStatus();

  if (!status.ok) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>System status</CardTitle>
          <CardDescription>
            <Badge variant="destructive">Database unreachable</Badge>
          </CardDescription>
        </CardHeader>
        <CardContent className="text-sm text-muted-foreground">
          <p>{status.error}</p>
          <p className="mt-2">
            Run <code>pnpm db:up</code> and <code>pnpm db:migrate</code>.
          </p>
        </CardContent>
      </Card>
    );
  }

  const rows = [
    ["Profile items", status.counts.profileItems],
    ["Raw jobs", status.counts.jobsRaw],
    ["Normalized jobs", status.counts.jobs],
    ["Scores", status.counts.scores],
    ["Applications", status.counts.applications],
    ["LLM calls", status.counts.llmCalls],
  ] as const;

  return (
    <Card>
      <CardHeader>
        <CardTitle>System status</CardTitle>
        <CardDescription className="flex gap-2">
          <Badge>Postgres connected</Badge>
          <Badge variant={status.pgvectorVersion ? "secondary" : "destructive"}>
            {status.pgvectorVersion ? `pgvector ${status.pgvectorVersion}` : "pgvector missing"}
          </Badge>
        </CardDescription>
      </CardHeader>
      <CardContent>
        <Table>
          <TableBody>
            {rows.map(([label, count]) => (
              <TableRow key={label}>
                <TableCell>{label}</TableCell>
                <TableCell className="text-right tabular-nums">{count}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}

async function ModelRoutingCard() {
  // Model choice comes from runtime env vars, so read it per request, not at build time.
  await connection();
  const routes = LLM_TASKS.map((task) => resolveTaskModel(task, process.env));

  return (
    <Card>
      <CardHeader>
        <CardTitle>Model routing</CardTitle>
        <CardDescription>Which model runs each LLM task (config/models.ts + env).</CardDescription>
      </CardHeader>
      <CardContent>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Task</TableHead>
              <TableHead>Model</TableHead>
              <TableHead>Effort</TableHead>
              <TableHead className="text-right">Source</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {routes.map((route) => (
              <TableRow key={route.task}>
                <TableCell className="font-mono text-xs">{route.task}</TableCell>
                <TableCell className="font-mono text-xs">{route.model}</TableCell>
                <TableCell>{route.effort}</TableCell>
                <TableCell className="text-right text-muted-foreground">{route.source}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}

async function JobsCard() {
  await connection();
  const counts = await getJobCounts(getDb(), MAX_POSTING_AGE_DAYS).catch(() => null);
  const rows = counts
    ? ([
        ["Normalized", counts.normalized, "/jobs?view=all"],
        ["Passed the hard filters", counts.passed, "/jobs"],
        ["…with flexible hours", counts.flexible, "/jobs?hours=flexible"],
        ["…scored", counts.scored, "/jobs"],
        ["…strong matches", counts.strong, "/jobs?verdict=strong"],
        ["…possible matches", counts.possible, "/jobs?verdict=possible"],
        ["Opened (applied)", counts.opened, "/jobs?view=all&opened=opened"],
        ["Filtered out", counts.filteredOut, "/jobs?view=filtered"],
        ["Pasted by hand", counts.manual, "/jobs?view=all&source=manual"],
      ] as const)
    : [];

  return (
    <Card>
      <CardHeader>
        <CardTitle>Jobs</CardTitle>
        <CardDescription>
          Posted in the last {MAX_POSTING_AGE_DAYS} days. Refresh with <code>pnpm ingest</code>, <code>pnpm process</code>{" "}
          and <code>pnpm score</code>.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">No jobs yet.</p>
        ) : (
          <Table>
            <TableBody>
              {rows.map(([label, count, href]) => (
                <TableRow key={label}>
                  <TableCell>
                    <Link href={href} className="hover:underline">
                      {label}
                    </Link>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{count.toLocaleString("en-US")}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}

async function TrackerCard() {
  await connection();
  const counts = await getTrackerCounts(getDb()).catch(() => null);
  const total = counts ? APPLICATION_STATUSES.reduce((sum, status) => sum + counts[status], 0) : 0;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Link href="/tracker" className="hover:underline">
            Tracker
          </Link>
          {counts && counts.followUpsDue > 0 && <Badge variant="destructive">{counts.followUpsDue} follow-up{counts.followUpsDue === 1 ? "" : "s"} due</Badge>}
        </CardTitle>
        <CardDescription>Applications by status. Opening a posting from the app counts as applying.</CardDescription>
      </CardHeader>
      <CardContent>
        {!counts || total === 0 ? (
          <p className="text-sm text-muted-foreground">No applications yet.</p>
        ) : (
          <Table>
            <TableBody>
              {APPLICATION_STATUSES.filter((status) => counts[status] > 0).map((status) => (
                <TableRow key={status}>
                  <TableCell>{STATUS_LABELS[status]}</TableCell>
                  <TableCell className="text-right tabular-nums">{counts[status]}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}

function formatAgo(seconds: number): string {
  const minutes = Math.round(seconds / 60);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `${hours} h ago` : `${Math.round(hours / 24)} days ago`;
}

async function SourcesCard() {
  await connection();
  // A missing table or DB outage is already shown by the status card.
  const sources = await getSourceSummary(getDb()).catch(() => null);

  return (
    <Card>
      <CardHeader>
        <CardTitle>Job sources</CardTitle>
        <CardDescription>
          Raw postings per source. Refresh with <code>pnpm ingest</code>.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {!sources || sources.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No postings yet. Run <code>pnpm ingest</code>.
          </p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Source</TableHead>
                <TableHead className="text-right">Postings</TableHead>
                <TableHead className="text-right">Duplicates</TableHead>
                <TableHead className="text-right">Last seen</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {sources.map((row) => (
                <TableRow key={row.source}>
                  <TableCell>{SOURCE_LABELS[row.source]}</TableCell>
                  <TableCell className="text-right tabular-nums">{row.postings.toLocaleString("en-US")}</TableCell>
                  <TableCell className="text-right tabular-nums">{row.duplicates}</TableCell>
                  <TableCell className="text-right text-muted-foreground">
                    {formatAgo(row.secondsSinceSeen)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}
