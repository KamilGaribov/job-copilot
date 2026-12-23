"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { getDb } from "@/db/client";
import {
  addProfileItem,
  deleteProfileItem,
  getExtractedProfile,
  updatePositioning,
  updateProfileItem,
  updateProfileSummary,
} from "@/db/queries/profile";
import { getEmbedder } from "@/embeddings";
import { getLlm } from "@/llm";
import { llmErrorMessage } from "@/llm/user-message";
import { MAX_PDF_BYTES, PdfTextError } from "@/pdf/extract-text";
import {
  embedMissingProfileItems,
  importCv,
  parseSkillList,
  summaryFromProfile,
  type ProfileDeps,
} from "@/pipeline/profile";
import { PositioningSchema, ProfileSummarySchema } from "@/schemas/profile";
import type { ActionState } from "./action-state";

// Single-user local app: there is no auth layer (see README). Inputs are still validated,
// because a Server Action is a public POST endpoint for anyone who can reach the app.

function deps(): ProfileDeps {
  return { db: getDb(), llm: getLlm(), getEmbedder };
}

const ok = (message: string): ActionState => ({ status: "success", message });
const fail = (message: string): ActionState => ({ status: "error", message });

/** Map known failures to messages for the UI; log the rest without any CV content. */
function toUserMessage(error: unknown): string {
  if (error instanceof PdfTextError) return error.message;
  const llmMessage = llmErrorMessage(error, "this CV");
  if (llmMessage) return llmMessage;
  console.error("[profile] unexpected error:", error instanceof Error ? `${error.name}: ${error.message}` : error);
  return "Something went wrong. Check the server log.";
}

async function embedAfterEdit(): Promise<string> {
  try {
    const { embedded } = await embedMissingProfileItems(deps());
    return embedded > 0 ? " Embedding updated." : "";
  } catch (error) {
    return ` Embedding failed: ${error instanceof Error ? error.message : "unknown error"}`;
  }
}

export async function uploadCvAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const file = formData.get("cv");
  if (!(file instanceof File) || file.size === 0) return fail("Choose a PDF file first.");
  if (file.size > MAX_PDF_BYTES) return fail("The PDF is larger than 5 MB.");

  try {
    const result = await importCv(
      { fileName: file.name.slice(0, 200), bytes: new Uint8Array(await file.arrayBuffer()) },
      deps(),
    );
    refresh();
    const embedding = result.embeddingError
      ? ` Embeddings failed: ${result.embeddingError}`
      : ` ${result.embedded} items embedded.`;
    return ok(
      `Extracted ${result.itemCount} profile items with ${result.extractModel} ($${result.extractCostUsd.toFixed(4)}).${embedding}`,
    );
  } catch (error) {
    return fail(toUserMessage(error));
  }
}

const SummaryForm = z.object({
  yearsExperience: z.string().trim(),
  titles: z.string(),
  coreSkills: z.string(),
  aiSkills: z.string(),
});

export async function saveSummaryAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const form = SummaryForm.safeParse(Object.fromEntries(formData));
  if (!form.success) return fail("Invalid form data.");

  const years = form.data.yearsExperience === "" ? null : Number(form.data.yearsExperience);
  const summary = ProfileSummarySchema.safeParse({
    yearsExperience: years,
    titles: parseSkillList(form.data.titles),
    coreSkills: parseSkillList(form.data.coreSkills),
    aiSkills: parseSkillList(form.data.aiSkills),
  });
  if (!summary.success) return fail("Years of experience must be a number between 0 and 60.");

  if (!(await updateProfileSummary(getDb(), summary.data))) return fail("Upload a CV first.");
  refresh();
  return ok("Summary saved.");
}

export async function resetSummaryAction(): Promise<ActionState> {
  const extracted = await getExtractedProfile(getDb());
  if (!extracted) return fail("Upload a CV first.");
  await updateProfileSummary(getDb(), summaryFromProfile(extracted));
  refresh();
  return ok("Summary reset to the values extracted from the CV.");
}

export async function savePositioningAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const text = (name: string) => {
    const value = formData.get(name);
    return typeof value === "string" ? value.trim() : "";
  };
  const positioning = PositioningSchema.safeParse({
    aboutMe: text("aboutMe"),
    targetRoles: parseSkillList(text("targetRoles")),
    goals: text("goals"),
  });
  if (!positioning.success) return fail("Too long: keep About me under 4,000 characters and goals under 2,000.");
  if (!(await updatePositioning(getDb(), positioning.data))) return fail("Upload a CV first.");
  refresh();
  return ok("Positioning saved.");
}

const ItemFields = z.object({
  text: z.string().trim().min(1, "Text is required.").max(1_000, "Keep items under 1000 characters."),
  context: z.string().trim().max(200).transform((value) => value || null),
  skills: z.string().max(1_000).transform(parseSkillList),
});

function firstIssue(error: z.ZodError): string {
  return error.issues[0]?.message ?? "Invalid input.";
}

export async function saveItemAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = ItemFields.extend({ id: z.coerce.number().int().positive() }).safeParse(Object.fromEntries(formData));
  if (!parsed.success) return fail(firstIssue(parsed.error));

  const { id, ...patch } = parsed.data;
  if (!(await updateProfileItem(getDb(), id, patch))) return fail("Item not found.");
  const note = await embedAfterEdit();
  refresh();
  return ok(`Item saved.${note}`);
}

export async function addItemAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = ItemFields.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return fail(firstIssue(parsed.error));

  await addProfileItem(getDb(), parsed.data);
  const note = await embedAfterEdit();
  refresh();
  return ok(`Item added.${note}`);
}

export async function deleteItemAction(formData: FormData): Promise<void> {
  const id = z.coerce.number().int().positive().safeParse(formData.get("id"));
  if (!id.success) return;
  await deleteProfileItem(getDb(), id.data);
  refresh();
}

export async function embedMissingAction(): Promise<ActionState> {
  try {
    const { embedded } = await embedMissingProfileItems(deps());
    refresh();
    return ok(embedded > 0 ? `${embedded} item(s) embedded.` : "All items already have embeddings.");
  } catch (error) {
    return fail(error instanceof Error ? error.message : "Embedding failed.");
  }
}
