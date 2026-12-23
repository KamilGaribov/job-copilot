/**
 * Import a CV from the command line: the same pipeline as the /profile upload form.
 *   pnpm profile:import path/to/cv.pdf
 */
import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import { closeDb, getDb } from "@/db/client";
import { getEmbedder } from "@/embeddings";
import { getLlm } from "@/llm";
import { importCv } from "@/pipeline/profile";

const path = process.argv[2];
if (!path) {
  console.error("Usage: pnpm profile:import <cv.pdf>");
  process.exit(1);
}

try {
  const bytes = new Uint8Array(await readFile(path));
  const result = await importCv({ fileName: basename(path), bytes }, { db: getDb(), llm: getLlm(), getEmbedder });
  // Counts and cost only: never print CV content.
  console.log(
    [
      `Imported ${basename(path)}: ${result.pages} page(s), ${result.itemCount} profile items.`,
      `Extraction: ${result.extractModel}, $${result.extractCostUsd.toFixed(5)}.`,
      result.embeddingError
        ? `Embeddings FAILED: ${result.embeddingError}`
        : `Embeddings: ${result.embedded} item(s) embedded.`,
    ].join("\n"),
  );
} catch (error) {
  console.error(error instanceof Error ? `${error.name}: ${error.message}` : error);
  process.exitCode = 1;
} finally {
  await closeDb();
}
