import type { Db } from "@/db/client";
import {
  getItemsMissingEmbeddings,
  replaceProfile,
  setItemEmbeddings,
  type NewProfileItem,
} from "@/db/queries/profile";
import type { Embedder } from "@/embeddings/client";
import type { LlmClient } from "@/llm/client";
import { extractPdfText } from "@/pdf/extract-text";
import {
  buildProfileExtractUserContent,
  PROFILE_EXTRACT_PROMPT_VERSION,
  PROFILE_EXTRACT_SYSTEM,
} from "@/prompts/profile-extract.v1";
import { ProfileSchema, type Achievement, type Profile, type ProfileSummary } from "@/schemas/profile";

export interface ProfileDeps {
  db: Db;
  llm: LlmClient;
  /** Lazy, so a missing OPENAI_API_KEY only skips embeddings instead of failing the upload. */
  getEmbedder: () => Embedder;
}

function normalizeForCompare(text: string): string {
  return text.toLowerCase().replace(/\s+/g, " ").trim();
}

/** Trim, drop empty values and duplicates (case-insensitive), keep first-seen order. */
export function uniqueStrings(values: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const value of values) {
    const trimmed = value.trim();
    const key = normalizeForCompare(trimmed);
    if (!trimmed || seen.has(key)) continue;
    seen.add(key);
    result.push(trimmed);
  }
  return result;
}

/**
 * Parse a comma- or newline-separated skill list typed into a form. Commas inside
 * parentheses do not split, so "SSO (SAML, OIDC)" survives the round trip through
 * the form, which shows lists joined with ", ".
 */
export function parseSkillList(input: string): string[] {
  const parts: string[] = [];
  let current = "";
  let depth = 0;
  for (const char of input) {
    if (char === "(") depth += 1;
    if (char === ")") depth = Math.max(0, depth - 1);
    if (char === "\n" || (char === "," && depth === 0)) {
      parts.push(current);
      current = "";
      // A newline always ends an entry, even after an unclosed "(".
      if (char === "\n") depth = 0;
      continue;
    }
    current += char;
  }
  parts.push(current);
  return uniqueStrings(parts);
}

/** LLM achievements → profile_items rows. Empty and duplicate items are dropped. */
export function toProfileItemRows(achievements: Achievement[]): NewProfileItem[] {
  const seen = new Set<string>();
  const rows: NewProfileItem[] = [];
  for (const achievement of achievements) {
    const text = achievement.text.trim();
    const key = normalizeForCompare(text);
    if (!text || seen.has(key)) continue;
    seen.add(key);
    rows.push({
      text,
      context: achievement.context?.trim() || null,
      skills: uniqueStrings(achievement.skills),
      position: rows.length,
    });
  }
  return rows;
}

/** The editable summary as it starts after an upload (or a reset): the extracted values, de-duplicated. */
export function summaryFromProfile(extracted: Profile): ProfileSummary {
  return {
    yearsExperience: extracted.yearsExperience,
    titles: uniqueStrings(extracted.titles),
    coreSkills: uniqueStrings(extracted.coreSkills),
    aiSkills: uniqueStrings(extracted.aiSkills),
  };
}

/**
 * What gets embedded for one CV item. The skills line adds technology names that the
 * bullet may only imply, which helps matching against a job's skill requirements.
 * The role/company context is left out on purpose: company names add noise to similarity.
 */
export function profileItemEmbeddingInput(item: { text: string; skills: string[] }): string {
  return item.skills.length > 0 ? `${item.text}\nSkills: ${item.skills.join(", ")}` : item.text;
}

/** Embed every profile item that has no vector yet (new upload, or edited items). */
export async function embedMissingProfileItems(deps: ProfileDeps): Promise<{ embedded: number }> {
  const items = await getItemsMissingEmbeddings(deps.db);
  if (items.length === 0) return { embedded: 0 };

  const vectors = await deps.getEmbedder().embedTexts(items.map(profileItemEmbeddingInput));
  await setItemEmbeddings(
    deps.db,
    items.map((item, index) => {
      const embedding = vectors[index];
      if (!embedding) throw new Error("Embedding count does not match item count");
      return { id: item.id, embedding };
    }),
  );
  return { embedded: items.length };
}

export interface ImportCvResult {
  pages: number;
  itemCount: number;
  embedded: number;
  /** Set when the profile was saved but embeddings could not be computed. */
  embeddingError: string | null;
  extractModel: string;
  extractCostUsd: number;
}

/** CV PDF → text → structured profile (LLM) → profile + profile_items → embeddings. */
export async function importCv(
  input: { fileName: string; bytes: Uint8Array },
  deps: ProfileDeps,
): Promise<ImportCvResult> {
  const { text, pages } = await extractPdfText(input.bytes);

  const result = await deps.llm.generateStructured({
    task: "profile_extract",
    promptVersion: PROFILE_EXTRACT_PROMPT_VERSION,
    system: PROFILE_EXTRACT_SYSTEM,
    userContent: buildProfileExtractUserContent(text),
    schema: ProfileSchema,
  });

  const extracted = result.data;
  const items = toProfileItemRows(extracted.achievements);

  await replaceProfile(
    deps.db,
    {
      fileName: input.fileName,
      rawText: text,
      extracted,
      summary: summaryFromProfile(extracted),
      extractModel: result.servedModel,
      extractPromptVersion: PROFILE_EXTRACT_PROMPT_VERSION,
    },
    items,
  );

  // The profile is saved even if embeddings fail; /profile offers a retry.
  let embedded = 0;
  let embeddingError: string | null = null;
  try {
    embedded = (await embedMissingProfileItems(deps)).embedded;
  } catch (error) {
    embeddingError = error instanceof Error ? error.message : "Embedding failed";
  }

  return {
    pages,
    itemCount: items.length,
    embedded,
    embeddingError,
    extractModel: result.servedModel,
    extractCostUsd: result.costUsd,
  };
}
