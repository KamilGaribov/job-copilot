import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { PREFILTER } from "@config/scoring";
import { SOURCE_LABELS } from "@config/sources";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { getDb } from "@/db/client";
import { getApplication } from "@/db/queries/applications";
import { getJobDetail, getJobScores, type JobDetail, type StoredScore } from "@/db/queries/jobs";
import { getProfileView } from "@/db/queries/profile";
import { closestProfileItems, type ClosestItem } from "@/db/queries/scoring";
import { letterProfileFrom, letterSources } from "@/pipeline/cover-letter-run";
import { DIMENSION_LABELS, DIMENSIONS } from "@/pipeline/score";
import {
  formatAge,
  formatDate,
  formatOpened,
  formatStatedPay,
  formatUsdPerHour,
  HOURS_HINTS,
  HOURS_LABELS,
  percent,
  postingLinkLabel,
  VERDICT_LABELS,
  verdictVariant,
} from "../format";
import { PostingLink } from "../posting-link";
import { ApplicationCard, CoverLetterCard } from "./application-cards";
import { ScoreButton } from "./score-button";

export default function JobPage(props: PageProps<"/jobs/[id]">) {
  return (
    <div className="flex flex-col gap-6">
      <Link href="/jobs" className="text-sm text-muted-foreground hover:text-foreground">
        ← Jobs
      </Link>
      <Suspense fallback={<p className="text-sm text-muted-foreground">Loading the job…</p>}>
        {props.params.then(({ id }) => (
          <JobDetailView id={id} />
        ))}
      </Suspense>
    </div>
  );
}

async function JobDetailView({ id }: { id: string }) {
  await connection();
  const jobId = Number(id);
  if (!Number.isInteger(jobId) || jobId <= 0) notFound();
  const db = getDb();
  const [job, scores, closest, application, profile] = await Promise.all([
    getJobDetail(db, jobId),
    getJobScores(db, jobId),
    closestProfileItems(db, jobId, PREFILTER.closestItems),
    getApplication(db, jobId),
    getProfileView(db),
  ]);
  if (!job) notFound();
  const sources = profile ? letterSources(letterProfileFrom(profile)) : new Map<number, string>();
  const n = job.normalized;
  const [latest, ...older] = scores;

  return (
    <>
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-2xl font-semibold tracking-tight">{n.title}</h1>
          {n.aiRelated && <Badge variant="secondary">AI</Badge>}
          {n.seniority !== "unknown" && <Badge variant="outline">{n.seniority}</Badge>}
        </div>
        <p className="text-sm text-muted-foreground">
          {n.company ?? "Company not named"} · via {SOURCE_LABELS[job.source]} · posted {formatAge(job.ageDays)}
          {job.ageDays !== null && job.ageDays > 0 && " ago"}
          {n.employmentType !== "unknown" && ` · ${n.employmentType.replace("_", " ")}`}
        </p>
        <div className="flex flex-wrap items-center gap-4">
          {job.url && (
            <PostingLink
              jobId={job.id}
              label={postingLinkLabel(job.source, SOURCE_LABELS[job.source])}
              openedLabel={formatOpened(job.openedAt)}
              className="font-medium"
            />
          )}
          <ScoreButton jobId={job.id} label={latest ? "Score again" : job.hardFilterPassed ? "Score this job" : "Score anyway"} />
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="flex flex-col gap-6 lg:col-span-2">
          {latest ? <ScoreCard score={latest} stale={job.scoreStale} /> : <NotScoredCard job={job} />}
          {older.length > 0 && <ScoreHistory scores={older} />}
          <CoverLetterCard jobId={job.id} letter={application?.coverLetter ?? null} sources={sources} mentionsCoverLetter={job.mentionsCoverLetter} />
          <Card>
            <CardHeader>
              <CardTitle>Original posting</CardTitle>
              <CardDescription>The text as collected from {SOURCE_LABELS[job.source]}. The facts on the right were read from it.</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="whitespace-pre-wrap text-sm leading-relaxed">{job.description}</div>
            </CardContent>
          </Card>
        </div>
        <div className="flex flex-col gap-6">
          <ApplicationCard jobId={job.id} application={application} />
          <FactsCard job={job} />
          <FiltersCard job={job} />
          <ClosestItemsCard job={job} items={closest} />
        </div>
      </div>
    </>
  );
}

function ScoreCard({ score, stale }: { score: StoredScore; stale: boolean }) {
  const reasons = new Map(score.reasons.map((reason) => [reason.dimension, reason.text]));
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-3">
          <span className="text-3xl tabular-nums">{score.score}</span>
          <span className="text-muted-foreground">/ 100</span>
          <Badge variant={verdictVariant(score.verdict)}>{VERDICT_LABELS[score.verdict]}</Badge>
        </CardTitle>
        <CardDescription>
          Skills, scope and AI relevance judged by {score.model} ({score.promptVersion}); hours and pay scored by code from the
          checked facts. The total is added up in code. {formatDate(score.createdAt)}
          {score.costUsd !== null && ` · $${score.costUsd.toFixed(4)}`}
        </CardDescription>
        {stale && <p className="text-sm text-amber-700 dark:text-amber-400">The posting changed after this score. Score it again.</p>}
      </CardHeader>
      <CardContent className="flex flex-col gap-5">
        {score.dealbreakers.length > 0 && (
          <div className="rounded-lg border border-destructive/40 p-3">
            <p className="text-sm font-medium text-destructive">Dealbreakers (the score is capped)</p>
            <ul className="mt-1 list-disc pl-5 text-sm">
              {score.dealbreakers.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </div>
        )}
        <div className="flex flex-col gap-4">
          {DIMENSIONS.map((dimension) => {
            const part = score.dimensionScores[dimension];
            if (!part) return null;
            return (
              <div key={dimension} className="flex flex-col gap-1">
                <div className="flex items-baseline justify-between gap-3 text-sm">
                  <span className="font-medium">
                    {DIMENSION_LABELS[dimension]} <span className="font-normal text-muted-foreground">· {part.level.replaceAll("_", " ")}</span>
                  </span>
                  <span className="tabular-nums text-muted-foreground">
                    {part.points} / {part.max}
                  </span>
                </div>
                <div className="h-1.5 rounded-full bg-muted">
                  <div className="h-1.5 rounded-full bg-primary" style={{ width: `${(part.points / part.max) * 100}%` }} />
                </div>
                {reasons.get(dimension) && <p className="text-sm text-muted-foreground">{reasons.get(dimension)}</p>}
              </div>
            );
          })}
        </div>
        <TextList title="Gaps" items={score.gaps} empty="None found." />
        <TextList title="Questions to ask" items={score.questionsToAsk} empty="None." />
      </CardContent>
    </Card>
  );
}

function NotScoredCard({ job }: { job: JobDetail }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Not scored yet</CardTitle>
        <CardDescription>
          {job.hardFilterPassed
            ? "pnpm score scores the jobs closest to your CV first. Use the button above to score this one now (a few cents)."
            : "This job failed the hard filters, so it is not scored automatically. You can still score it with the button above."}
        </CardDescription>
      </CardHeader>
    </Card>
  );
}

function ScoreHistory({ scores }: { scores: StoredScore[] }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Earlier scores</CardTitle>
      </CardHeader>
      <CardContent>
        <ul className="flex flex-col gap-1 text-sm">
          {scores.map((score) => (
            <li key={score.id} className="flex flex-wrap gap-2">
              <span className="tabular-nums font-medium">{score.score}</span>
              <span>{VERDICT_LABELS[score.verdict]}</span>
              <span className="text-muted-foreground">
                {formatDate(score.createdAt)} · {score.model} · {score.promptVersion}
              </span>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}

function FactsCard({ job }: { job: JobDetail }) {
  const n = job.normalized;
  const pay = formatStatedPay(n);
  const usd = formatUsdPerHour(job.salaryUsdHourlyMin, job.salaryUsdHourlyMax);
  const hours = n.workingHours;
  const hoursText =
    hours.kind === "not_stated"
      ? "Not stated"
      : hours.kind === "flexible"
        ? "Flexible"
        : [hours.kind === "overlap" ? `${hours.overlapHours ?? "?"} h overlap` : "Fixed", hours.start && hours.end ? `${hours.start}–${hours.end}` : null, hours.timeZone]
            .filter(Boolean)
            .join(" ");
  const facts: [string, React.ReactNode][] = [
    ["Remote", n.remote],
    ["Location", n.locationRestrictions ?? "Not stated"],
    ["Regions", n.allowedRegions.length > 0 ? n.allowedRegions.join(", ").replaceAll("_", " ") : "—"],
    ["Countries", n.allowedCountries.length > 0 ? n.allowedCountries.join(", ") : "—"],
    ["Hours", hoursText],
    ["Pay", pay ? `${pay}${usd && !(n.salaryCurrency === "USD" && n.salaryPeriod === "hour") ? ` (${usd})` : ""}` : "Not stated"],
    ["Must have", n.mustHaveSkills.join(", ") || "—"],
    ["Nice to have", n.niceToHaveSkills.join(", ") || "—"],
  ];
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Facts</CardTitle>
        <CardDescription>
          Read from the posting by {job.normalizeModel ?? "the model"} ({job.normalizePromptVersion ?? "unknown prompt"}).
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3 text-sm">
        <p>{n.summary}</p>
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5">
          {facts.map(([label, value]) => (
            <div key={label} className="contents">
              <dt className="text-muted-foreground">{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      </CardContent>
    </Card>
  );
}

function FiltersCard({ job }: { job: JobDetail }) {
  const notes = [...job.normalizeWarnings, ...job.filterWarnings];
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          Hard filters
          <Badge variant={job.hardFilterPassed ? "secondary" : "destructive"}>{job.hardFilterPassed ? "Passed" : "Filtered out"}</Badge>
        </CardTitle>
        {job.hoursFit && (
          <CardDescription>
            Hours: {HOURS_LABELS[job.hoursFit]}. {HOURS_HINTS[job.hoursFit]}
          </CardDescription>
        )}
      </CardHeader>
      {(job.hardFilterReasons.length > 0 || notes.length > 0) && (
        <CardContent className="flex flex-col gap-1 text-sm">
          {job.hardFilterReasons.map((reason) => (
            <p key={reason} className="text-destructive">
              ✗ {reason}
            </p>
          ))}
          {notes.map((note) => (
            <p key={note} className="text-amber-700 dark:text-amber-400">
              ! {note}
            </p>
          ))}
        </CardContent>
      )}
    </Card>
  );
}

function ClosestItemsCard({ job, items }: { job: JobDetail; items: ClosestItem[] }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Closest CV items</CardTitle>
        <CardDescription>
          {job.hasEmbedding
            ? `By embedding similarity: best ${percent(job.similarityMax)}, mean over all items ${percent(job.similarityMean)}. A hint for the scorer, not a verdict.`
            : "No embedding yet: run pnpm process (jobs that passed the filters), or score the job."}
        </CardDescription>
      </CardHeader>
      {items.length > 0 && (
        <CardContent>
          <ol className="flex flex-col gap-2 text-sm">
            {items.map((item) => (
              <li key={item.id} className="flex gap-2">
                <span className="tabular-nums text-muted-foreground">{percent(item.similarity)}</span>
                <span>
                  <span className="text-muted-foreground">[{item.id}]</span> {item.text}
                </span>
              </li>
            ))}
          </ol>
        </CardContent>
      )}
    </Card>
  );
}

function TextList({ title, items, empty }: { title: string; items: string[]; empty: string }) {
  return (
    <div className="flex flex-col gap-1">
      <p className="text-sm font-medium">{title}</p>
      {items.length === 0 ? (
        <p className="text-sm text-muted-foreground">{empty}</p>
      ) : (
        <ul className="list-disc pl-5 text-sm">
          {items.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
