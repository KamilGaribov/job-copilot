"use server";

import { getDb } from "@/db/client";
import { getLlm } from "@/llm";
import { llmErrorMessage } from "@/llm/user-message";
import { addManualJob, ManualJobInputSchema, type AddManualJobResult } from "@/pipeline/manual";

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
    const result = await addManualJob(parsed.data, { db: getDb(), llm: getLlm() });
    return { status: "success", result };
  } catch (error) {
    const message = llmErrorMessage(error, "this posting");
    // Never log the pasted text: only the error class and message.
    if (!message) console.error("[paste] unexpected error:", error instanceof Error ? `${error.name}: ${error.message}` : error);
    return { status: "error", message: message ?? "Something went wrong. Check the server log." };
  }
}
