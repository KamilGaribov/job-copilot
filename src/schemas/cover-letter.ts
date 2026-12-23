import { z } from "zod";

/*
 * The cover letter the model writes (structured output). The .describe() texts are part
 * of the prompt.
 *
 * A letter is paragraphs of segments: a sentence or clause plus the ids of the CV items it
 * is based on. That makes grounding checkable in code (every id must exist, every number
 * must appear in a cited item or the posting) and lets the UI show, on hover, which CV
 * item backs each claim.
 */

export const LetterSegmentSchema = z.object({
  text: z.string().describe("One sentence or clause of the letter, exactly as it should read. Segments are joined with one space."),
  itemIds: z
    .array(z.number().int())
    .describe("Ids of the CV items (or profile fact 0) this text is based on. Empty when the text makes no claim about the candidate."),
});
export type LetterSegment = z.infer<typeof LetterSegmentSchema>;

export const CoverLetterSchema = z.object({
  paragraphs: z
    .array(z.object({ segments: z.array(LetterSegmentSchema) }))
    .describe("3–4 short paragraphs, at most 180 words in total. No greeting line, no sign-off, no name."),
  cvHighlights: z
    .array(
      z.object({
        itemId: z.number().int().describe("A CV item id."),
        reason: z.string().describe("Why to move it up for this job, in a few words."),
      }),
    )
    .describe("2–4 CV items worth moving to the top of the CV for this job, most relevant first."),
});
export type CoverLetterOutput = z.infer<typeof CoverLetterSchema>;

/** What is stored in applications.cover_letter: the letter plus how it was made and checked. */
export const StoredCoverLetterSchema = CoverLetterSchema.extend({
  text: z.string(),
  wordCount: z.number(),
  /** True when the final draft passed every code check. */
  verified: z.boolean(),
  /** What the code checks found in the final draft (shown as a warning). */
  problems: z.array(z.string()),
  attempts: z.number(),
  model: z.string(),
  promptVersion: z.string(),
  costUsd: z.number(),
  createdAt: z.string(),
});
export type StoredCoverLetter = z.infer<typeof StoredCoverLetterSchema>;
