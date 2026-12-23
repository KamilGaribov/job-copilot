import { Fragment } from "react";
import { COVER_LETTER } from "@config/applications";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { APPLICATION_STATUSES, type ApplicationStatus, type ApplicationView } from "@/db/queries/applications";
import type { LetterSegment, StoredCoverLetter } from "@/schemas/cover-letter";
import { saveFollowUpAction, setStatusAction } from "../actions";
import { formatDate, STATUS_LABELS, statusVariant } from "../format";
import { CopyButton } from "./copy-button";
import { LetterButton } from "./letter-button";
import { NotesForm } from "./notes-form";

/** Id → how the source reads in a tooltip and in the sources list. */
export type LetterSources = ReadonlyMap<number, string>;

// ---------------------------------------------------------------------------
// Application: status, follow-up, notes
// ---------------------------------------------------------------------------

function StatusButton({ jobId, status, label }: { jobId: number; status: ApplicationStatus; label: string }) {
  return (
    <form action={setStatusAction}>
      <input type="hidden" name="jobId" value={jobId} />
      <input type="hidden" name="status" value={status} />
      <Button type="submit" size="sm" variant="outline">
        {label}
      </Button>
    </form>
  );
}

export function ApplicationCard({ jobId, application }: { jobId: number; application: ApplicationView | null }) {
  if (!application) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Application</CardTitle>
          <CardDescription>Not in the tracker yet. Opening the posting link marks the job as applied.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-2">
          <StatusButton jobId={jobId} status="shortlisted" label="Shortlist" />
          <StatusButton jobId={jobId} status="applied" label="Mark applied" />
        </CardContent>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          Application
          <Badge variant={statusVariant(application.status)}>{STATUS_LABELS[application.status]}</Badge>
          {application.followUpDue && <Badge variant="destructive">Follow-up due</Badge>}
        </CardTitle>
        <CardDescription>
          {application.appliedAt ? `Applied ${formatDate(application.appliedAt)}.` : "Not applied yet."} Updated{" "}
          {formatDate(application.updatedAt)}.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {application.status === "shortlisted" && <StatusButton jobId={jobId} status="applied" label="Mark applied" />}
        {/* key: remount when the value changes elsewhere (a button, the posting link), so the field shows it. */}
        <form key={`status-${application.status}`} action={setStatusAction} className="flex flex-wrap items-center gap-2">
          <input type="hidden" name="jobId" value={jobId} />
          <label htmlFor={`status-${jobId}`} className="w-24 text-sm text-muted-foreground">
            Status
          </label>
          <select
            id={`status-${jobId}`}
            name="status"
            defaultValue={application.status}
            className="h-8 rounded-lg border border-input bg-transparent px-2 text-sm"
          >
            {APPLICATION_STATUSES.map((status) => (
              <option key={status} value={status}>
                {STATUS_LABELS[status]}
              </option>
            ))}
          </select>
          <Button type="submit" size="sm" variant="outline">
            Save
          </Button>
        </form>
        <form key={`follow-up-${application.followUpAt ?? "none"}`} action={saveFollowUpAction} className="flex flex-wrap items-center gap-2">
          <input type="hidden" name="jobId" value={jobId} />
          <label htmlFor={`follow-up-${jobId}`} className="w-24 text-sm text-muted-foreground">
            Follow up on
          </label>
          <Input id={`follow-up-${jobId}`} type="date" name="followUpAt" defaultValue={application.followUpAt ?? ""} className="w-auto" />
          <Button type="submit" size="sm" variant="outline">
            Save
          </Button>
        </form>
        <NotesForm jobId={jobId} notes={application.notes} />
      </CardContent>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Cover letter
// ---------------------------------------------------------------------------

function sourceText(id: number, sources: LetterSources): string {
  return sources.get(id) ?? `[${id}] is not in your profile now (the CV changed since, or the id is wrong).`;
}

/** A cited sentence: dotted underline, the CV items it is based on on hover. */
function Segment({ segment, sources }: { segment: LetterSegment; sources: LetterSources }) {
  if (segment.itemIds.length === 0) return <span>{segment.text}</span>;
  return (
    <span
      title={segment.itemIds.map((id) => sourceText(id, sources)).join("\n\n")}
      className="cursor-help underline decoration-muted-foreground/60 decoration-dotted underline-offset-4"
    >
      {segment.text}
    </span>
  );
}

function citedIds(letter: StoredCoverLetter): number[] {
  return [...new Set(letter.paragraphs.flatMap((paragraph) => paragraph.segments.flatMap((segment) => segment.itemIds)))];
}

export function CoverLetterCard({
  jobId,
  letter,
  sources,
  mentionsCoverLetter,
}: {
  jobId: number;
  letter: StoredCoverLetter | null;
  sources: LetterSources;
  mentionsCoverLetter: boolean;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2 text-base">
          Cover letter
          {mentionsCoverLetter && (
            <Badge variant="outline" title="The posting mentions a cover letter, a motivation letter or a 'why us' answer.">
              Posting mentions a cover letter
            </Badge>
          )}
        </CardTitle>
        <CardDescription>
          {letter
            ? `Written by ${letter.model} (${letter.promptVersion}) · ${letter.wordCount} words · ${letter.attempts} attempt${letter.attempts === 1 ? "" : "s"} · $${letter.costUsd.toFixed(4)} · ${formatDate(new Date(letter.createdAt))}`
            : `Written only when you ask: at most ${COVER_LETTER.maxWords} words, from your CV items only, and every claim cites the item it is based on. About 5 cents.`}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {letter && (
          <>
            {!letter.verified && (
              <div className="rounded-lg border border-amber-500/40 p-3 text-sm">
                <p className="font-medium text-amber-700 dark:text-amber-400">
                  The checks still found problems after {letter.attempts} attempt{letter.attempts === 1 ? "" : "s"}. Read the letter closely before you send it.
                </p>
                <ul className="mt-1 list-disc pl-5">
                  {letter.problems.map((problem) => (
                    <li key={problem}>{problem}</li>
                  ))}
                </ul>
              </div>
            )}
            <div className="flex flex-col gap-3 rounded-lg border p-4 text-sm leading-relaxed">
              {letter.paragraphs.map((paragraph, i) => (
                <p key={i}>
                  {paragraph.segments.map((segment, j) => (
                    <Fragment key={j}>
                      {j > 0 && " "}
                      <Segment segment={segment} sources={sources} />
                    </Fragment>
                  ))}
                </p>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <CopyButton text={letter.text} />
              <span className="text-xs text-muted-foreground">
                Hover a dotted sentence to see the CV item behind it. Plain sentences make no claim about you.
              </span>
            </div>
            <div className="flex flex-col gap-1">
              <p className="text-sm font-medium">Sources</p>
              <ul className="flex flex-col gap-1 text-sm text-muted-foreground">
                {citedIds(letter).map((id) => (
                  <li key={id}>{sourceText(id, sources)}</li>
                ))}
              </ul>
            </div>
            {letter.cvHighlights.length > 0 && (
              <div className="flex flex-col gap-1">
                <p className="text-sm font-medium">Move these up in your CV for this job</p>
                <ol className="list-decimal pl-5 text-sm">
                  {letter.cvHighlights.map((highlight) => (
                    <li key={highlight.itemId}>
                      <span className="text-muted-foreground">{sourceText(highlight.itemId, sources)}</span> — {highlight.reason}
                    </li>
                  ))}
                </ol>
              </div>
            )}
          </>
        )}
        <LetterButton jobId={jobId} label={letter ? "Write again" : "Write cover letter"} />
      </CardContent>
    </Card>
  );
}
