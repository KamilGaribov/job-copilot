/**
 * Run job normalization on the hand-checked postings and report field-level accuracy (Milestone 7).
 *   pnpm eval:extract                         all cases in evals/extract/cases, results saved to evals/results/
 *   pnpm eval:extract --model claude-sonnet-5-5   compare another model
 *   pnpm eval:extract --out dir               save the results somewhere else
 *
 * About $0.002 per case with Haiku. Nothing is written to the database except the llm_calls log.
 */
import { parseArgs } from "node:util";
import { EVAL_PATHS } from "@config/evals";
import { resolveTaskModel } from "@config/models";
import { closeDb } from "@/db/client";
import { getEnv } from "@/env";
import { buildExtractEvalResult, formatExtractEvalReport, loadExtractCases, runExtractEval } from "@/evals/extract-eval";
import { writeResult } from "@/evals/results";
import { describeError, getLlm } from "@/llm";

const { values } = parseArgs({
  options: {
    model: { type: "string" },
    cases: { type: "string", default: EVAL_PATHS.extractCases },
    out: { type: "string", default: EVAL_PATHS.results },
  },
});

try {
  const cases = await loadExtractCases(values.cases);
  const model = resolveTaskModel("job_normalize", getEnv(), values.model).model;
  const createdAt = new Date().toISOString();
  console.log(`${cases.length} cases on ${model}.`);

  const { runs, errors } = await runExtractEval(getLlm(), cases, {
    runTag: `eval:extract:${createdAt}`,
    modelOverride: values.model,
    onCase: (run) => {
      const correct = run.checks.filter((check) => check.correct).length;
      console.log(`  ${correct === run.checks.length ? "✓" : "✗"} ${run.id}: ${correct}/${run.checks.length}`);
    },
    onError: (id, error) => console.log(`  ! ${id}: ${describeError(error)}`),
  });

  if (runs.length === 0) {
    console.log("No case ran, so there is nothing to report.");
    process.exitCode = 1;
  } else {
    const result = buildExtractEvalResult({ runs, errors, createdAt, requestedModel: model });
    console.log(`\n${formatExtractEvalReport(result)}`);
    console.log(`\nSaved ${await writeResult(values.out, result)}`);
  }
} catch (error) {
  console.error(error instanceof Error ? `${error.name}: ${error.message}` : error);
  process.exitCode = 1;
} finally {
  await closeDb();
}
