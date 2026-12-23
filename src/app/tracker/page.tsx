import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { FOLLOW_UP_AFTER_DAYS, FOLLOW_UP_STATUSES } from "@config/applications";
import { SOURCE_LABELS } from "@config/sources";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { getDb } from "@/db/client";
import { APPLICATION_STATUSES, listApplications, type ApplicationStatus, type TrackerRow } from "@/db/queries/applications";
import { followedUpAction, setStatusAction } from "../jobs/actions";
import {
  formatCalendarDate,
  formatDate,
  formatFollowUp,
  formatOpened,
  postingLinkLabel,
  STATUS_LABELS,
  VERDICT_LABELS,
  verdictVariant,
} from "../jobs/format";
import { PostingLink } from "../jobs/posting-link";

const STATUS_HINTS: Record<ApplicationStatus, string> = {
  shortlisted: "Jobs you plan to apply to. Opening the posting link moves a job to Applied.",
  applied: `Waiting for an answer. A follow-up is suggested ${FOLLOW_UP_AFTER_DAYS} days after applying.`,
  interview: "In the interview process.",
  offer: "Offers.",
  rejected: "Closed by the company.",
  archived: "Closed by you.",
};

const isOpen = (status: ApplicationStatus) => (FOLLOW_UP_STATUSES as readonly string[]).includes(status);

export default function TrackerPage() {
  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Tracker</h1>
        <p className="text-sm text-muted-foreground">
          Every job you shortlisted, applied to or wrote a letter for. Follow-ups that are due come first.
        </p>
      </div>
      <Suspense fallback={<p className="text-sm text-muted-foreground">Loading applications…</p>}>
        <TrackerView />
      </Suspense>
    </div>
  );
}

async function TrackerView() {
  await connection();
  const rows = await listApplications(getDb());

  if (rows.length === 0) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>No applications yet</CardTitle>
          <CardDescription>
            Shortlist a job on its page, or open a posting from <Link href="/jobs" className="underline">/jobs</Link>: for you,
            opening a posting means applying, so it lands here as Applied.
          </CardDescription>
        </CardHeader>
      </Card>
    );
  }

  const due = rows.filter((row) => row.followUpDue);
  return (
    <>
      {due.length > 0 && (
        <Card className="border-destructive/40">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              Follow-ups due <Badge variant="destructive">{due.length}</Badge>
            </CardTitle>
            <CardDescription>
              Send a short note to the recruiter or hiring manager, then press &quot;Followed up&quot; to set the next reminder{" "}
              {FOLLOW_UP_AFTER_DAYS} days ahead.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ApplicationTable rows={due} showFollowUpDone />
          </CardContent>
        </Card>
      )}
      {APPLICATION_STATUSES.map((status) => {
        const group = rows.filter((row) => row.status === status);
        if (group.length === 0) return null;
        return (
          <Card key={status}>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                {STATUS_LABELS[status]} <Badge variant="outline">{group.length}</Badge>
              </CardTitle>
              <CardDescription>{STATUS_HINTS[status]}</CardDescription>
            </CardHeader>
            <CardContent>
              <ApplicationTable rows={group} />
            </CardContent>
          </Card>
        );
      })}
    </>
  );
}

function ApplicationTable({ rows, showFollowUpDone = false }: { rows: TrackerRow[]; showFollowUpDone?: boolean }) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Job</TableHead>
          <TableHead>Score</TableHead>
          <TableHead>Applied</TableHead>
          <TableHead>Follow-up</TableHead>
          <TableHead className="text-right">Status</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((row) => (
          <TableRow key={row.jobId} className={row.followUpDue ? "bg-destructive/5" : undefined}>
            <TableCell className="max-w-md whitespace-normal">
              <div className="flex flex-col gap-1">
                <Link href={`/jobs/${row.jobId}`} className="font-medium hover:underline">
                  {row.title}
                </Link>
                <span className="text-xs text-muted-foreground">
                  {row.company ?? "Company not named"} · {SOURCE_LABELS[row.source]}
                  {row.hasCoverLetter && " · letter written"}
                </span>
                {row.url && (
                  <PostingLink
                    jobId={row.jobId}
                    label={postingLinkLabel(row.source, SOURCE_LABELS[row.source])}
                    openedLabel={formatOpened(row.openedAt)}
                    className="text-xs"
                  />
                )}
                {row.notes && <span className="line-clamp-2 text-xs text-muted-foreground">{row.notes}</span>}
              </div>
            </TableCell>
            <TableCell>
              {row.score !== null && row.verdict ? (
                <Badge variant={verdictVariant(row.verdict)}>
                  {row.score} · {VERDICT_LABELS[row.verdict]}
                </Badge>
              ) : (
                <span className="text-muted-foreground">—</span>
              )}
            </TableCell>
            <TableCell className="text-muted-foreground">{row.appliedAt ? formatDate(row.appliedAt) : "—"}</TableCell>
            <TableCell>
              {row.followUpAt ? (
                <div className="flex flex-col gap-1">
                  <span className={row.followUpDue ? "font-medium text-destructive" : undefined}>{formatCalendarDate(row.followUpAt)}</span>
                  {/* Only open applications get reminders; for a closed one the date is just a record. */}
                  {isOpen(row.status) && <span className="text-xs text-muted-foreground">{formatFollowUp(row.followUpInDays)}</span>}
                  {showFollowUpDone && (
                    <form action={followedUpAction}>
                      <input type="hidden" name="jobId" value={row.jobId} />
                      <Button type="submit" size="xs" variant="outline">
                        Followed up
                      </Button>
                    </form>
                  )}
                </div>
              ) : (
                <span className="text-muted-foreground">—</span>
              )}
            </TableCell>
            <TableCell className="text-right">
              <form key={`${row.jobId}-${row.status}`} action={setStatusAction} className="inline-flex items-center gap-2">
                <input type="hidden" name="jobId" value={row.jobId} />
                <select
                  name="status"
                  defaultValue={row.status}
                  aria-label={`Status of ${row.title}`}
                  className="h-7 rounded-lg border border-input bg-transparent px-2 text-sm"
                >
                  {APPLICATION_STATUSES.map((status) => (
                    <option key={status} value={status}>
                      {STATUS_LABELS[status]}
                    </option>
                  ))}
                </select>
                <Button type="submit" size="xs" variant="outline">
                  Save
                </Button>
              </form>
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
