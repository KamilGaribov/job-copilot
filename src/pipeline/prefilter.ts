import type { Db } from "@/db/client";
import { loadJobsToEmbed, refreshSimilarities, saveJobEmbeddings } from "@/db/queries/scoring";
import type { Embedder } from "@/embeddings/client";
import type { NormalizedJob } from "@/schemas/job";

/*
 * Semantic prefilter (spec 7.4): embed each job that passed the hard filters, compare it
 * with every CV item by cosine similarity in Postgres, and rank jobs by a mix of the best
 * single match and the mean (config/scoring.ts). Only the top of that ranking goes to the
 * expensive LLM scorer. An embedding costs about a thousandth of a scoring call.
 */

/**
 * What gets embedded for a job: the normalized title, summary and skills. The raw
 * description is left out on purpose: company boilerplate, benefits and legal text would
 * pull every job toward the same "generic posting" point and blur the comparison with the
 * short CV items, which are embedded the same way (text plus a skills line).
 */
export function jobEmbeddingInput(job: Pick<NormalizedJob, "title" | "summary" | "mustHaveSkills" | "niceToHaveSkills">): string {
  const lines = [job.title, job.summary];
  if (job.mustHaveSkills.length > 0) lines.push(`Skills: ${job.mustHaveSkills.join(", ")}`);
  if (job.niceToHaveSkills.length > 0) lines.push(`Nice to have: ${job.niceToHaveSkills.join(", ")}`);
  return lines.filter((line) => line.trim().length > 0).join("\n");
}

export interface PrefilterDeps {
  db: Db;
  /** Lazy, so a missing OPENAI_API_KEY only skips this step. */
  getEmbedder: () => Embedder;
}

/** Embed passed jobs that have no vector, then refresh every job's similarity to the CV. */
export async function embedAndRank(
  deps: PrefilterDeps,
  options: { maxAgeDays: number; jobIds?: readonly number[]; runTag?: string },
): Promise<{ embedded: number; ranked: number }> {
  const pending = await loadJobsToEmbed(deps.db, options.maxAgeDays, options.jobIds);
  if (pending.length > 0) {
    const vectors = await deps.getEmbedder().embedTexts(
      pending.map((job) => jobEmbeddingInput(job.normalized)),
      { runTag: options.runTag },
    );
    await saveJobEmbeddings(
      deps.db,
      pending.map((job, index) => {
        const embedding = vectors[index];
        if (!embedding) throw new Error("Embedding count does not match job count");
        return { id: job.id, embedding };
      }),
    );
  }
  const ranked = await refreshSimilarities(deps.db);
  return { embedded: pending.length, ranked };
}
