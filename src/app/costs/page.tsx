import { connection } from "next/server";
import { Suspense } from "react";
import { PREFILTER } from "@config/scoring";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { getDb } from "@/db/client";
import {
  getCostTotals,
  getDailySpend,
  getEvalRunSpend,
  getSpendByModel,
  getSpendByPurpose,
  getUnitCosts,
  type UnitCosts,
} from "@/db/queries/costs";
import { DailySpendChart } from "./daily-spend-chart";

const usd = (value: number | null, digits?: number) => {
  if (value === null) return "—";
  // Embeddings cost a few millionths of a dollar per job: "$0.00000" would read as free.
  if (digits === undefined && value > 0 && value < 0.00001) return "< $0.00001";
  const places = digits ?? (value === 0 ? 2 : value < 0.01 ? 5 : value < 1 ? 4 : 2);
  return `$${value.toFixed(places)}`;
};
const tokens = (value: number) => (value >= 1_000_000 ? `${(value / 1_000_000).toFixed(1)}M` : value >= 1_000 ? `${Math.round(value / 1_000)}K` : String(value));
const pct = (value: number | null) => (value === null ? "—" : `${Math.round(value * 100)}%`);

export default function CostsPage() {
  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Costs</h1>
        <p className="text-sm text-muted-foreground">
          Every LLM and embedding call, from the llm_calls log: tokens and cost from the price table in config/pricing.ts. Days are Baku days.
        </p>
      </div>
      <Suspense fallback={<p className="text-sm text-muted-foreground">Loading costs…</p>}>
        <CostsView />
      </Suspense>
    </div>
  );
}

async function CostsView() {
  await connection();
  const db = getDb();
  const [totals, days, purposes, models, evalRuns, units] = await Promise.all([
    getCostTotals(db),
    getDailySpend(db, 30),
    getSpendByPurpose(db),
    getSpendByModel(db),
    getEvalRunSpend(db),
    getUnitCosts(db),
  ]);

  const tiles = [
    { label: "Spent so far", value: usd(totals.allTimeUsd, 2), note: `${totals.calls.toLocaleString("en-US")} calls${totals.failedCalls ? `, ${totals.failedCalls} failed` : ""}` },
    { label: "This week", value: usd(totals.weekUsd, 2), note: "since Monday, Baku time" },
    { label: "Today", value: usd(totals.todayUsd, 2), note: "Baku time" },
    { label: "Evals", value: usd(totals.evalUsd, 2), note: "pnpm eval:score and eval:extract" },
  ];

  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {tiles.map((tile) => (
          <Card key={tile.label}>
            <CardHeader>
              <CardDescription>{tile.label}</CardDescription>
              <CardTitle className="text-2xl tabular-nums">{tile.value}</CardTitle>
              <p className="text-xs text-muted-foreground">{tile.note}</p>
            </CardHeader>
          </Card>
        ))}
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Spend per day</CardTitle>
          <CardDescription>The last 30 days. Hover or focus a column for the day&apos;s spend and calls.</CardDescription>
        </CardHeader>
        <CardContent>
          <DailySpendChart days={days} />
        </CardContent>
      </Card>

      <CostPer100Card units={units} />

      <Card>
        <CardHeader>
          <CardTitle>By task</CardTitle>
          <CardDescription>Average cost and latency count successful calls. Cache share: input tokens read from the prompt cache, which cost 5% (Opus) to 10% (Haiku) of the input price.</CardDescription>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Task</TableHead>
                <TableHead className="text-right">Calls</TableHead>
                <TableHead className="text-right">Spend</TableHead>
                <TableHead className="text-right">Per call</TableHead>
                <TableHead className="text-right">Latency</TableHead>
                <TableHead className="text-right">Cache share</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {purposes.map((row) => (
                <TableRow key={row.purpose}>
                  <TableCell className="font-mono text-xs">{row.purpose}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {row.calls}
                    {row.failed > 0 && <span className="text-destructive"> ({row.failed} failed)</span>}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{usd(row.usd)}</TableCell>
                  <TableCell className="text-right tabular-nums">{usd(row.avgUsd)}</TableCell>
                  <TableCell className="text-right tabular-nums">{(row.avgLatencyMs / 1000).toFixed(1)} s</TableCell>
                  <TableCell className="text-right tabular-nums">{row.purpose === "embedding" ? "—" : pct(row.cacheShare)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>By model</CardTitle>
          <CardDescription>The model that served each call (after any fallback), per task.</CardDescription>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Model</TableHead>
                <TableHead>Task</TableHead>
                <TableHead className="text-right">Calls</TableHead>
                <TableHead className="text-right">Input</TableHead>
                <TableHead className="text-right">Cached input</TableHead>
                <TableHead className="text-right">Output</TableHead>
                <TableHead className="text-right">Spend</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {models.map((row) => (
                <TableRow key={`${row.model}-${row.purpose}`}>
                  <TableCell className="font-mono text-xs">{row.model}</TableCell>
                  <TableCell className="font-mono text-xs">{row.purpose}</TableCell>
                  <TableCell className="text-right tabular-nums">{row.calls}</TableCell>
                  <TableCell className="text-right tabular-nums">{tokens(row.inputTokens)}</TableCell>
                  <TableCell className="text-right tabular-nums">{tokens(row.cacheReadTokens)}</TableCell>
                  <TableCell className="text-right tabular-nums">{tokens(row.outputTokens)}</TableCell>
                  <TableCell className="text-right tabular-nums">{usd(row.usd)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {evalRuns.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Eval runs</CardTitle>
            <CardDescription>Calls grouped by their run tag. Results are on /evals.</CardDescription>
          </CardHeader>
          <CardContent>
            <Table>
              <TableBody>
                {evalRuns.map((run) => (
                  <TableRow key={run.runTag}>
                    <TableCell className="font-mono text-xs">{run.runTag}</TableCell>
                    <TableCell className="text-right tabular-nums">{run.calls} calls</TableCell>
                    <TableCell className="text-right tabular-nums">{usd(run.usd)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      <p className="text-xs text-muted-foreground">
        Not in this log: <code>pnpm test:live</code> (its calls are logged in memory only, a few cents per run). The provider consoles have the full bill
        and the monthly spend limit.
      </p>
    </>
  );
}

function CostPer100Card({ units }: { units: UnitCosts }) {
  const pass = units.passRate;
  const per100 = (unit: number | null, share = 1) => (unit === null ? null : unit * 100 * share);
  const normalize = per100(units.normalizeUsd);
  const embed = pass === null ? null : per100(units.embedUsd, pass);
  const score = pass === null ? null : per100(units.scoreUsd, pass);
  const total = normalize !== null && embed !== null && score !== null ? normalize + embed + score : null;
  const rows = [
    { step: "Normalize each posting that passes the free pre-screen (Haiku)", unit: units.normalizeUsd, cost: normalize },
    { step: `Embed the ${pct(pass)} that pass the hard filters`, unit: units.embedUsd, cost: embed },
    { step: `Score those ${pct(pass)} (Opus)`, unit: units.scoreUsd, cost: score },
  ];

  return (
    <Card>
      <CardHeader>
        <CardTitle>Cost per 100 jobs</CardTitle>
        <CardDescription>
          From the average cost per job so far (eval runs left out) and the share of normalized jobs that pass the filters. This is the cost if every passed
          job is scored; <code>pnpm score</code> scores the best {PREFILTER.topN} per run, so a run usually costs less.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Step</TableHead>
              <TableHead className="text-right">Per job</TableHead>
              <TableHead className="text-right">Per 100 postings</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={row.step}>
                <TableCell>{row.step}</TableCell>
                <TableCell className="text-right tabular-nums">{usd(row.unit)}</TableCell>
                <TableCell className="text-right tabular-nums">{usd(row.cost)}</TableCell>
              </TableRow>
            ))}
            <TableRow>
              <TableCell className="font-medium">Whole pipeline</TableCell>
              <TableCell />
              <TableCell className="text-right font-medium tabular-nums">{usd(total, 2)}</TableCell>
            </TableRow>
            <TableRow>
              <TableCell className="text-muted-foreground">A cover letter, when you ask for one (Opus)</TableCell>
              <TableCell className="text-right tabular-nums text-muted-foreground">{usd(units.letterUsd)}</TableCell>
              <TableCell />
            </TableRow>
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}
