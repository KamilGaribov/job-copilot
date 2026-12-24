import { join } from "node:path";
import { connection } from "next/server";
import { Suspense } from "react";
import { EVAL_PATHS, SCORE_LABELING } from "@config/evals";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { listResults, type ExtractEvalResult, type ScoreEvalResult } from "@/evals/results";
import { readScoreDataset, type ScoreLabel } from "@/evals/score-dataset";
import { VERDICTS } from "@/pipeline/score";
import { formatDateTime, VERDICT_LABELS } from "../jobs/format";

const pct = (value: number | null) => (value === null ? "—" : `${Math.round(value * 100)}%`);
const num = (value: number | null) => (value === null ? "—" : value.toFixed(2));
const seconds = (ms: number | null) => (ms === null ? "—" : `${(ms / 1000).toFixed(1)} s`);
const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;

export default function EvalsPage() {
  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Evals</h1>
        <p className="text-sm text-muted-foreground">
          How well the LLM steps do on data with known answers. Results are files in {EVAL_PATHS.results}/, one per run, so prompt versions and models can be
          compared.
        </p>
      </div>
      <Suspense fallback={<p className="text-sm text-muted-foreground">Loading results…</p>}>
        <EvalsView />
      </Suspense>
    </div>
  );
}

async function EvalsView() {
  // Files can change between requests (a new eval run), so read them per request.
  await connection();
  // The bundler cannot follow these paths, so it is told not to trace them;
  // outputFileTracingIncludes in next.config.ts ships the eval files with this route instead.
  const root = process.cwd();
  const [{ results, invalid }, dataset] = await Promise.all([
    listResults(join(/*turbopackIgnore: true*/ root, EVAL_PATHS.results)),
    readScoreDataset(join(/*turbopackIgnore: true*/ root, EVAL_PATHS.scoreDataset)),
  ]);
  const scoreRuns = results.filter((result): result is ScoreEvalResult => result.kind === "score");
  const extractRuns = results.filter((result): result is ExtractEvalResult => result.kind === "extract");

  return (
    <>
      <ScoreEvalCard runs={scoreRuns} labels={dataset.labels} />
      <ExtractEvalCard runs={extractRuns} />
      {invalid.length > 0 && <p className="text-xs text-muted-foreground">Skipped {count(invalid.length, "result file")} that do not match the current format: {invalid.join(", ")}.</p>}
    </>
  );
}

function Tile({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="flex flex-col gap-0.5 rounded-lg border p-3">
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className="text-xl font-semibold tabular-nums">{value}</span>
      {note && <span className="text-xs text-muted-foreground">{note}</span>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Scoring
// ---------------------------------------------------------------------------

function DatasetStatus({ labels }: { labels: ScoreLabel[] }) {
  const byLabel = VERDICTS.map((verdict) => `${labels.filter((label) => label.label === verdict).length} ${verdict}`).join(", ");
  return (
    <p className="text-sm text-muted-foreground">
      Labeled: <span className="font-medium text-foreground">{labels.length}</span> of {SCORE_LABELING.target} jobs
      {labels.length > 0 && ` (${byLabel})`}.{" "}
      {labels.length < SCORE_LABELING.target ? (
        <>
          Run <code>pnpm eval:label</code> to label {labels.length === 0 ? "" : "the rest of "}them (free; about a minute per job).
        </>
      ) : (
        <>
          Run <code>pnpm eval:score</code> after a prompt or model change (about $0.02 per job).
        </>
      )}
    </p>
  );
}

function ScoreEvalCard({ runs, labels }: { runs: ScoreEvalResult[]; labels: ScoreLabel[] }) {
  const [latest] = runs;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Scoring</CardTitle>
        <CardDescription>
          Your own strong / possible / weak labels on real jobs against the scorer&apos;s verdicts. The labeled sample is stratified by the scorer&apos;s
          verdict, plus jobs never scored (mostly below the prefilter cut), so every class is in it.
        </CardDescription>
        <DatasetStatus labels={labels} />
      </CardHeader>
      {latest ? (
        <CardContent className="flex flex-col gap-6">
          <ScoreRun result={latest} />
          {runs.length > 1 && <ScoreHistory runs={runs} />}
        </CardContent>
      ) : (
        <CardContent>
          <p className="text-sm text-muted-foreground">No scoring eval has run yet.</p>
        </CardContent>
      )}
    </Card>
  );
}

function ScoreRun({ result }: { result: ScoreEvalResult }) {
  const m = result.metrics;
  const sweep = m.thresholdSweep;
  const sweepChanged = sweep.best.strong !== sweep.current.strong || sweep.best.possible !== sweep.current.possible;
  const changed = result.rows.filter((row) => row.changedSinceLabel).length;
  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-muted-foreground">
        Latest run: {formatDateTime(new Date(result.createdAt))} · {result.promptVersion} · {result.models.join(", ") || result.requestedModel} ·{" "}
        {result.evaluated} of {result.labeled} labeled jobs
      </p>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Tile label="Accuracy" value={pct(m.accuracy)} note="verdict = your label" />
        <Tile label="Spearman" value={num(m.spearman)} note="score vs label, −1 to 1" />
        <Tile label="Strong/weak mix-ups" value={String(m.offByTwo)} note="the costly errors" />
        <Tile label="Cost" value={`$${result.cost.totalUsd.toFixed(2)}`} note={`${seconds(result.cost.avgLatencyMs)} per job on average`} />
      </div>
      <div className="grid gap-6 lg:grid-cols-2">
        <div className="flex flex-col gap-2">
          <p className="text-sm font-medium">Confusion matrix</p>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>You \ app</TableHead>
                {VERDICTS.map((verdict) => (
                  <TableHead key={verdict} className="text-right">
                    {VERDICT_LABELS[verdict]}
                  </TableHead>
                ))}
                <TableHead className="text-right">Recall</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {VERDICTS.map((label) => (
                <TableRow key={label}>
                  <TableCell>{VERDICT_LABELS[label]}</TableCell>
                  {VERDICTS.map((predicted) => (
                    <TableCell key={predicted} className={`text-right tabular-nums ${label === predicted ? "font-semibold" : "text-muted-foreground"}`}>
                      {m.confusion[label][predicted]}
                    </TableCell>
                  ))}
                  <TableCell className="text-right tabular-nums">{pct(m.perClass[label].recall)}</TableCell>
                </TableRow>
              ))}
              <TableRow>
                <TableCell className="text-muted-foreground">Precision</TableCell>
                {VERDICTS.map((verdict) => (
                  <TableCell key={verdict} className="text-right tabular-nums">
                    {pct(m.perClass[verdict].precision)}
                  </TableCell>
                ))}
                <TableCell />
              </TableRow>
            </TableBody>
          </Table>
        </div>
        <div className="flex flex-col gap-3 text-sm">
          <div>
            <p className="font-medium">Verdict thresholds</p>
            <p className="text-muted-foreground">
              Now: strong ≥ {sweep.current.strong}, possible ≥ {sweep.current.possible} ({pct(sweep.current.accuracy)}).{" "}
              {sweepChanged
                ? `Best fit on these labels: strong ≥ ${sweep.best.strong}, possible ≥ ${sweep.best.possible} (${pct(sweep.best.accuracy)}). In-sample on a small set: confirm on more labels before changing config/scoring.ts.`
                : "No other thresholds fit these labels better."}
            </p>
          </div>
          <div>
            <p className="font-medium">Prefilter recall</p>
            <p className="text-muted-foreground">
              {m.prefilter.inTopN} of {m.prefilter.positives} jobs you labeled strong or possible rank in the prefilter&apos;s top {m.prefilter.topN} ({pct(m.prefilter.recall)}).
              Spearman between the embedding rank and your label: {num(m.prefilter.spearman)}.
            </p>
          </div>
          {result.errors.length > 0 && (
            <p className="text-destructive">
              {count(result.errors.length, "job")} failed in this run; see the pnpm eval:score output.
            </p>
          )}
          {changed > 0 && (
            <p className="text-muted-foreground">
              {count(changed, "posting")} changed after you labeled {changed === 1 ? "it" : "them"}: check {changed === 1 ? "that label" : "those labels"} below.
            </p>
          )}
        </div>
      </div>
      <details className="text-sm">
        <summary className="cursor-pointer text-muted-foreground">Every job in this run</summary>
        <Table className="mt-2">
          <TableHeader>
            <TableRow>
              <TableHead>Job</TableHead>
              <TableHead>You</TableHead>
              <TableHead>App</TableHead>
              <TableHead>Levels</TableHead>
              <TableHead className="text-right">Prefilter place</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {result.rows.map((row) => (
              <TableRow key={row.jobId}>
                <TableCell className="max-w-sm whitespace-normal">
                  {row.title}
                  {row.company && <span className="text-muted-foreground"> — {row.company}</span>}
                  {row.changedSinceLabel && <Badge variant="outline" className="ml-2">changed since labeled</Badge>}
                </TableCell>
                <TableCell>{VERDICT_LABELS[row.label]}</TableCell>
                <TableCell className={row.label === row.verdict ? undefined : "text-destructive"}>
                  {row.score} {VERDICT_LABELS[row.verdict]}
                  {row.capped && " (capped)"}
                </TableCell>
                <TableCell className="text-xs text-muted-foreground">
                  {row.levels.skills} · {row.levels.scope} · {row.levels.ai}
                </TableCell>
                <TableCell className="text-right tabular-nums">{row.prefilterPosition ?? "—"}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </details>
    </div>
  );
}

function ScoreHistory({ runs }: { runs: ScoreEvalResult[] }) {
  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm font-medium">All runs</p>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>When</TableHead>
            <TableHead>Prompt</TableHead>
            <TableHead>Model</TableHead>
            <TableHead className="text-right">Jobs</TableHead>
            <TableHead className="text-right">Accuracy</TableHead>
            <TableHead className="text-right">Spearman</TableHead>
            <TableHead className="text-right">Cost</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {runs.map((run) => (
            <TableRow key={run.createdAt}>
              <TableCell>{formatDateTime(new Date(run.createdAt))}</TableCell>
              <TableCell className="font-mono text-xs">{run.promptVersion}</TableCell>
              <TableCell className="font-mono text-xs">{run.models.join(", ") || run.requestedModel}</TableCell>
              <TableCell className="text-right tabular-nums">{run.evaluated}</TableCell>
              <TableCell className="text-right tabular-nums">{pct(run.metrics.accuracy)}</TableCell>
              <TableCell className="text-right tabular-nums">{num(run.metrics.spearman)}</TableCell>
              <TableCell className="text-right tabular-nums">${run.cost.totalUsd.toFixed(2)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Extraction
// ---------------------------------------------------------------------------

function ExtractEvalCard({ runs }: { runs: ExtractEvalResult[] }) {
  const [latest] = runs;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Extraction</CardTitle>
        <CardDescription>
          Job normalization on hand-checked postings in {EVAL_PATHS.extractCases}/, compared field by field with the expected values. Run{" "}
          <code>pnpm eval:extract</code> (well under a cent with Haiku).
        </CardDescription>
      </CardHeader>
      {latest ? (
        <CardContent className="flex flex-col gap-4">
          <p className="text-sm text-muted-foreground">
            Latest run: {formatDateTime(new Date(latest.createdAt))} · {latest.promptVersion} · {latest.models.join(", ") || latest.requestedModel} ·{" "}
            {latest.cases} cases
          </p>
          <div className="grid gap-3 sm:grid-cols-3">
            <Tile label="Fields correct" value={pct(latest.overall.accuracy)} note={`${latest.overall.correct} of ${latest.overall.total} checked`} />
            <Tile label="Must-have skills F1" value={num(latest.skillsF1Mean)} note="mean over cases" />
            <Tile label="Cost" value={`$${latest.cost.totalUsd.toFixed(4)}`} note={`${seconds(latest.cost.avgLatencyMs)} per case on average`} />
          </div>
          <div className="grid gap-6 lg:grid-cols-2">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Field</TableHead>
                  <TableHead className="text-right">Correct</TableHead>
                  <TableHead className="text-right">Accuracy</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {latest.fields.map((field) => (
                  <TableRow key={field.field}>
                    <TableCell className="font-mono text-xs">{field.field}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      {field.correct}/{field.total}
                    </TableCell>
                    <TableCell className={`text-right tabular-nums ${field.accuracy !== null && field.accuracy < 1 ? "text-destructive" : ""}`}>{pct(field.accuracy)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <div className="flex flex-col gap-2 text-sm">
              <p className="font-medium">Mismatches</p>
              {latest.perCase.every((run) => run.mismatches.length === 0) ? (
                <p className="text-muted-foreground">None: every checked field matched. A perfect score on a small set mostly says the set needs harder cases.</p>
              ) : (
                <ul className="flex flex-col gap-1">
                  {latest.perCase.flatMap((run) =>
                    run.mismatches.map((mismatch) => (
                      <li key={`${run.id}-${mismatch.field}`}>
                        <span className="font-mono text-xs">{run.id}</span> · {mismatch.field}: expected {JSON.stringify(mismatch.expected)}, got{" "}
                        {JSON.stringify(mismatch.actual)}
                      </li>
                    )),
                  )}
                </ul>
              )}
            </div>
          </div>
          {runs.length > 1 && (
            <div className="flex flex-col gap-2">
              <p className="text-sm font-medium">All runs</p>
              <Table>
                <TableBody>
                  {runs.map((run) => (
                    <TableRow key={run.createdAt}>
                      <TableCell>{formatDateTime(new Date(run.createdAt))}</TableCell>
                      <TableCell className="font-mono text-xs">{run.promptVersion}</TableCell>
                      <TableCell className="font-mono text-xs">{run.models.join(", ") || run.requestedModel}</TableCell>
                      <TableCell className="text-right tabular-nums">{pct(run.overall.accuracy)}</TableCell>
                      <TableCell className="text-right tabular-nums">${run.cost.totalUsd.toFixed(4)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      ) : (
        <CardContent>
          <p className="text-sm text-muted-foreground">No extraction eval has run yet.</p>
        </CardContent>
      )}
    </Card>
  );
}
