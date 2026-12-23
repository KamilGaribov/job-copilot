import { CLICHES, COVER_LETTER } from "@config/applications";
import type { LlmClient } from "@/llm/client";
import {
  buildCoverLetterUserContent,
  COVER_LETTER_PROMPT_VERSION,
  COVER_LETTER_SYSTEM,
  PROFILE_FACT_ID,
  type CoverLetterJobInput,
} from "@/prompts/cover-letter.v1";
import { CoverLetterSchema, type CoverLetterOutput, type StoredCoverLetter } from "@/schemas/cover-letter";

/*
 * Cover letter = one LLM draft + checks in code.
 *
 * The model writes the letter as segments that cite CV item ids. Code then checks what it
 * can check without another model: every id exists, every number in a claim appears in
 * the items it cites, the letter cites enough items, the length and the cliché list.
 * A draft with problems is written once more with the problems as feedback; if the second
 * draft still has problems, the better draft is kept and the problems are shown with it.
 *
 * What code cannot check: a claim with no number that cites no item, or cites the wrong
 * one. The citations on hover in the UI are there so the candidate can check those by eye.
 */

/** What the prompt and the checks need from the profile, built once per letter (or run). */
export interface LetterContext {
  /** buildCoverLetterProfileContent output: the cached prompt prefix. */
  profileContent: string;
  /** Id → the line the model saw for it, "[12] (context) text Skills: …" (profile fact 0 and every CV item). */
  sources: ReadonlyMap<number, string>;
}

// ---------------------------------------------------------------------------
// Cleaning and plain text
// ---------------------------------------------------------------------------

/** Trim segments, drop empty ones and empty paragraphs, dedupe ids and highlights. */
export function cleanLetter(output: CoverLetterOutput): CoverLetterOutput {
  const paragraphs = output.paragraphs
    .map((paragraph) => ({
      segments: paragraph.segments
        .map((segment) => ({ text: segment.text.trim(), itemIds: [...new Set(segment.itemIds)] }))
        .filter((segment) => segment.text.length > 0),
    }))
    .filter((paragraph) => paragraph.segments.length > 0);

  const seen = new Set<number>();
  const cvHighlights = output.cvHighlights
    .filter((highlight) => !seen.has(highlight.itemId) && seen.add(highlight.itemId))
    .slice(0, COVER_LETTER.maxHighlights)
    .map((highlight) => ({ itemId: highlight.itemId, reason: highlight.reason.trim().slice(0, 200) }));

  return { paragraphs, cvHighlights };
}

export function letterText(letter: Pick<CoverLetterOutput, "paragraphs">): string {
  return letter.paragraphs.map((paragraph) => paragraph.segments.map((segment) => segment.text).join(" ")).join("\n\n");
}

export function countWords(text: string): number {
  return text.split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word)).length;
}

// ---------------------------------------------------------------------------
// Numbers
// ---------------------------------------------------------------------------

const NUMBER_WORDS: Record<string, string> = {
  two: "2", three: "3", four: "4", five: "5", six: "6", seven: "7", eight: "8", nine: "9", ten: "10",
  eleven: "11", twelve: "12", fifteen: "15", twenty: "20", thirty: "30", fifty: "50", hundred: "100",
};
const NUMBER_WORD_PATTERN = new RegExp(`\\b(${Object.keys(NUMBER_WORDS).join("|")})\\b`, "gi");

/**
 * The numbers a text states, normalized: "1,200" → "1200", "05" → "5", "five" → "5".
 * Digits glued to a letter before them are part of a name (B2B, EC2, Web3), not a number.
 * "One" is left out: it is mostly not a count ("one of the", "the only one").
 */
export function numbersIn(text: string): string[] {
  const found: string[] = [];
  for (const match of text.matchAll(/(?<![\p{L}\d.,])\d[\d,]*(?:\.\d+)?/gu)) {
    const value = match[0].replace(/,(?=\d{3}\b)/g, "").replace(/[.,]+$/, "");
    const normalized = value.includes(".") ? value.replace(/^0+(?=\d)/, "") : String(Number(value.replace(/,/g, "")));
    if (normalized && normalized !== "NaN") found.push(normalized);
  }
  for (const match of text.matchAll(NUMBER_WORD_PATTERN)) {
    found.push(NUMBER_WORDS[match[1]!.toLowerCase()]!);
  }
  return [...new Set(found)];
}

const FIRST_PERSON = /\b(i|i'm|i've|i'd|me|my|mine|myself)\b/i;

function quote(text: string): string {
  return text.length > 80 ? `"${text.slice(0, 77)}…"` : `"${text}"`;
}

// ---------------------------------------------------------------------------
// Verification
// ---------------------------------------------------------------------------

/**
 * Every problem code can find in a letter, worded so it works both as feedback for the
 * second draft and as a warning for the candidate. An empty list means the letter passed.
 */
export function verifyCoverLetter(letter: CoverLetterOutput, sources: ReadonlyMap<number, string>, jobText: string): string[] {
  const problems: string[] = [];
  const jobNumbers = new Set(numbersIn(jobText));
  const citedItems = new Set<number>();

  for (const paragraph of letter.paragraphs) {
    for (const segment of paragraph.segments) {
      const known = segment.itemIds.filter((id) => sources.has(id));
      for (const id of segment.itemIds) {
        if (!sources.has(id)) problems.push(`${quote(segment.text)} cites item [${id}], which does not exist.`);
      }
      for (const id of known) if (id !== PROFILE_FACT_ID) citedItems.add(id);

      const numbers = numbersIn(segment.text);
      if (numbers.length === 0) continue;
      if (known.length > 0) {
        // The leading "[12]" is the id, not a fact: a claim of "12 projects" must not pass because of it.
        const allowed = new Set(known.flatMap((id) => numbersIn(sources.get(id)!.replace(/^\[\d+\]\s*/, ""))));
        for (const number of numbers) {
          if (!allowed.has(number)) {
            problems.push(
              `The number ${number} in ${quote(segment.text)} does not appear in the cited items ${known.map((id) => `[${id}]`).join(" ")}.`,
            );
          }
        }
      } else if (FIRST_PERSON.test(segment.text)) {
        problems.push(`${quote(segment.text)} states a number about the candidate but cites no item.`);
      } else {
        for (const number of numbers) {
          if (!jobNumbers.has(number)) problems.push(`The number ${number} in ${quote(segment.text)} is in neither the posting nor a cited item.`);
        }
      }
    }
  }

  if (citedItems.size < COVER_LETTER.minCitedItems) {
    problems.push(`The letter cites ${citedItems.size} CV item(s); base it on at least ${COVER_LETTER.minCitedItems}.`);
  }

  const text = letterText(letter);
  const words = countWords(text);
  if (words > COVER_LETTER.maxWords) problems.push(`Too long: ${words} words (the limit is ${COVER_LETTER.maxWords}).`);

  const lower = text.toLowerCase().replace(/[\u2018\u2019]/g, "'");
  for (const cliche of CLICHES) {
    if (lower.includes(cliche)) problems.push(`Uses the cliché "${cliche}".`);
  }

  for (const highlight of letter.cvHighlights) {
    if (!sources.has(highlight.itemId) || highlight.itemId === PROFILE_FACT_ID) {
      problems.push(`CV highlight [${highlight.itemId}] is not a CV item.`);
    }
  }
  if (letter.paragraphs.length === 0) problems.push("The letter is empty.");

  return [...new Set(problems)];
}

// ---------------------------------------------------------------------------
// Generation
// ---------------------------------------------------------------------------

export interface GenerateLetterOptions {
  runTag?: string;
  jobId?: number;
  modelOverride?: string;
  /** For tests: a fixed creation time. */
  now?: () => Date;
}

interface Draft {
  letter: CoverLetterOutput;
  problems: string[];
  model: string;
}

/** The posting text the number check accepts numbers from (uncited segments about the job). */
export function jobTextFor(job: CoverLetterJobInput): string {
  return [job.title, job.company ?? "", job.summary, job.description].join("\n");
}

/**
 * Draft, check, and draft once more with the problems as feedback if needed. Throws only
 * when the first call fails; a failed second call keeps the first draft and its problems.
 */
export async function generateCoverLetter(
  job: CoverLetterJobInput,
  context: LetterContext,
  llm: LlmClient,
  options: GenerateLetterOptions = {},
): Promise<StoredCoverLetter> {
  const jobText = jobTextFor(job);
  let best: Draft | null = null;
  let feedback: string[] = [];
  let costUsd = 0;
  let attempts = 0;

  while (attempts < COVER_LETTER.maxAttempts) {
    attempts += 1;
    let result;
    try {
      result = await llm.generateStructured({
        task: "cover_letter",
        promptVersion: COVER_LETTER_PROMPT_VERSION,
        system: COVER_LETTER_SYSTEM,
        cachedContext: context.profileContent,
        userContent: buildCoverLetterUserContent(job, feedback),
        schema: CoverLetterSchema,
        runTag: options.runTag,
        jobId: options.jobId,
        modelOverride: options.modelOverride,
      });
    } catch (error) {
      if (!best) throw error;
      // The first draft exists; keep it with its problems rather than lose it.
      attempts -= 1;
      break;
    }
    costUsd += result.costUsd;
    const letter = cleanLetter(result.data);
    const problems = verifyCoverLetter(letter, context.sources, jobText);
    // Ties go to the newer draft: it was written with the feedback.
    if (!best || problems.length <= best.problems.length) best = { letter, problems, model: result.servedModel };
    if (problems.length === 0) break;
    feedback = problems;
  }

  const final = best!;
  const text = letterText(final.letter);
  return {
    ...final.letter,
    text,
    wordCount: countWords(text),
    verified: final.problems.length === 0,
    problems: final.problems,
    attempts,
    model: final.model,
    promptVersion: COVER_LETTER_PROMPT_VERSION,
    costUsd,
    createdAt: (options.now?.() ?? new Date()).toISOString(),
  };
}
