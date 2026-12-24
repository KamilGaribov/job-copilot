/**
 * Label real jobs for the scoring eval (Milestone 7).
 *   pnpm eval:label                 show jobs one by one until 30 are labeled (resumes where you left off)
 *   pnpm eval:label --target 40     label more
 *   pnpm eval:label --dataset path  write somewhere else (for a trial run)
 *
 * No LLM call, no cost. Labels go to evals/score/dataset.jsonl as you type them.
 */
import { createInterface } from "node:readline";
import { parseArgs } from "node:util";
import { EVAL_PATHS, SCORE_LABELING } from "@config/evals";
import { MAX_POSTING_AGE_DAYS } from "@config/filters";
import { closeDb, getDb } from "@/db/client";
import { loadLabelCandidates, loadLabelCard } from "@/db/queries/evals";
import { LABEL_GUIDE, parseLabelAnswer, planLabelQueue, renderLabelCard, stratumOf } from "@/evals/label";
import { appendLabel, descriptionHash, readScoreDataset, removeLastLabel } from "@/evals/score-dataset";

const { values } = parseArgs({
  options: {
    target: { type: "string" },
    dataset: { type: "string", default: EVAL_PATHS.scoreDataset },
  },
});

const target = values.target === undefined ? SCORE_LABELING.target : Number(values.target);
if (!Number.isInteger(target) || target <= 0) {
  console.error("--target must be a positive whole number.");
  process.exit(1);
}
const path = values.dataset;

// One reader for the whole session. When input ends (Ctrl+D, or piped answers run out),
// every pending and later question gets null, which the loop treats as quit.
const lines: string[] = [];
let waiting: ((line: string | null) => void) | null = null;
let closed = false;
const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: process.stdin.isTTY });
rl.on("line", (line) => {
  if (waiting) {
    const resolve = waiting;
    waiting = null;
    resolve(line);
  } else {
    lines.push(line);
  }
});
rl.on("close", () => {
  closed = true;
  waiting?.(null);
  waiting = null;
});
function ask(prompt: string): Promise<string | null> {
  process.stdout.write(prompt);
  const queued = lines.shift();
  if (queued !== undefined) return Promise.resolve(queued);
  if (closed) return Promise.resolve(null);
  return new Promise((resolve) => {
    waiting = resolve;
  });
}

const db = getDb();
const skipped = new Set<number>();

try {
  const candidates = await loadLabelCandidates(db, MAX_POSTING_AGE_DAYS);
  console.log(`${LABEL_GUIDE}\n\nLabels are saved to ${path}.`);

  session: while (true) {
    const dataset = await readScoreDataset(path);
    if (dataset.errors.length > 0) console.log(`! ${dataset.errors.length} line(s) in ${path} are not valid labels and are ignored.`);
    const { labels } = dataset;
    if (labels.length >= target) {
      console.log(`\n${labels.length} jobs labeled: the set is complete. Run pnpm eval:score next.`);
      break;
    }
    const [jobId] = planLabelQueue(candidates, labels, skipped, target);
    if (jobId === undefined) {
      console.log(`\nNo more jobs to label (${labels.length} labeled). Ingest and process more jobs, or run pnpm eval:score with these.`);
      break;
    }
    const card = await loadLabelCard(db, jobId);
    if (!card) {
      skipped.add(jobId);
      continue;
    }

    let full = false;
    while (true) {
      console.log(`\n${renderLabelCard(card, { labeled: labels.length, target }, full)}`);
      const line = await ask("Label (s/p/w, or m k u q ?) > ");
      const answer = line === null ? ({ kind: "quit" } as const) : parseLabelAnswer(line);

      if (answer.kind === "label") {
        await appendLabel(path, {
          jobId: card.id,
          label: answer.label,
          note: answer.note,
          title: card.normalized.title,
          company: card.normalized.company,
          stratum: stratumOf(candidates.find((candidate) => candidate.id === card.id)?.verdict ?? null),
          descriptionSha256: descriptionHash(card.description),
          labeledAt: new Date().toISOString(),
        });
        console.log(`Saved: ${answer.label}${answer.note ? ` (${answer.note})` : ""}.`);
        continue session;
      }
      if (answer.kind === "more") {
        full = true;
        continue;
      }
      if (answer.kind === "skip") {
        skipped.add(card.id);
        continue session;
      }
      if (answer.kind === "undo") {
        const removed = await removeLastLabel(path);
        console.log(removed ? `Removed the label of job ${removed.jobId} (${removed.title}). It comes back later in the queue.` : "Nothing to undo.");
        continue session;
      }
      if (answer.kind === "quit") {
        const { labels: saved } = await readScoreDataset(path);
        console.log(`\nStopped. ${saved.length} of ${target} labeled; run pnpm eval:label again to continue.`);
        break session;
      }
      if (answer.kind === "help") {
        console.log(`\n${LABEL_GUIDE}`);
        continue;
      }
      console.log("Type s, p or w (optionally with a note), or m, k, u, q, ?.");
    }
  }
} catch (error) {
  console.error(error instanceof Error ? `${error.name}: ${error.message}` : error);
  process.exitCode = 1;
} finally {
  rl.close();
  await closeDb();
}
