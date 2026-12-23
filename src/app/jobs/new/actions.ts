"use server";

import { MAX_POSTING_AGE_DAYS } from "@config/filters";
import { getDb } from "@/db/client";
import { getEmbedder } from "@/embeddings";
import { getLlm } from "@/llm";
import { llmErrorMessage } from "@/llm/user-message";
import { addManualJob, ManualJobInputSchema, type AddManualJobResult } from "@/pipeline/manual";
import { embedAndRank } from "@/pipeline/prefilter";

// Single-user local app without auth (see README). A Server Action is still a public
// POST endpoint, so every field is validated before anything is stored or sent to a model.

export type PasteState =
  | { status: "idle" }
  | { status: "error"; message: string }
  | { status: "success"; result: AddManualJobResult };

const field = (formData: FormData, name: string) => {
  const value = formData.get(name);
  return typeof value === "string" ? value : "";
};

export async function pasteJobAction(_prev: PasteState, formData: FormData): Promise<PasteState> {
  const parsed = ManualJobInputSchema.safeParse({
    text: field(formData, "text"),
    url: field(formData, "url"),
    title: field(formData, "title"),
    company: field(formData, "company"),
  });
  if (!parsed.success) return { status: "error", message: parsed.error.issues[0]?.message ?? "Check the form." };

  try {
    const db = getDb();
    const result = await addManualJob(parsed.data, { db, llm: getLlm() });
    // Embed it now so its page shows the closest CV items. Best effort: it costs a fraction
    // of a cent, and a missing OpenAI key only leaves that panel empty.
    await embedAndRank({ db, getEmbedder }, { maxAgeDays: MAX_POSTING_AGE_DAYS, jobIds: [result.jobId] }).catch(() => null);
    return { status: "success", result };
  } catch (error) {
    const message = llmErrorMessage(error, "this posting");
    // Never log the pasted text: only the error class and message.
    if (!message) console.error("[paste] unexpected error:", error instanceof Error ? `${error.name}: ${error.message}` : error);
    return { status: "error", message: message ?? "Something went wrong. Check the server log." };
  }
}
