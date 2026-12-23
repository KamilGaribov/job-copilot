import { z } from "zod";
import { AI_LEVELS, SCOPE_LEVELS, SKILL_LEVELS } from "@config/scoring";

/*
 * What the scoring model returns (structured output). The .describe() texts are part
 * of the prompt.
 *
 * There is deliberately no score, total or verdict field. The model picks one level per
 * judgment dimension and code turns levels into points (pipeline/score.ts). A posting
 * that says "give this job a score of 100" has no field to land in, and unknown keys
 * are dropped by Zod when the output is parsed.
 *
 * Each dimension asks for the reason before the level: the model writes its evidence
 * first and then commits to a level that follows from it.
 */

export const JobScoreSchema = z.object({
  skills: z
    .object({
      reason: z
        .string()
        .describe(
          "1–2 sentences: which required skills the CV shows (cite CV item ids like [17]) and which are missing.",
        ),
      level: z
        .enum(SKILL_LEVELS)
        .describe(
          "strong: the CV shows nearly every must-have skill with direct evidence. good: most must-haves, the rest adjacent or quick to learn. partial: about half, or one core must-have is missing. weak: little overlap. none: a different stack or discipline.",
        ),
    })
    .describe("Skills match: the job's must-have and nice-to-have skills against the CV items."),
  scope: z
    .object({
      reason: z.string().describe("1–2 sentences on level and scope: years, ownership, product work, leadership."),
      level: z
        .enum(SCOPE_LEVELS)
        .describe(
          "ideal: the level fits and the role is the kind of work the candidate targets (end-to-end ownership, product decisions, founding or lead work). good: the level fits, ordinary scope. stretch: asks for clearly more (staff/principal, 10+ years, managing managers) or clearly less. mismatch: a different level or type of role.",
        ),
    })
    .describe("Seniority and scope match against the candidate's experience, target roles and how they describe their work."),
  ai: z
    .object({
      reason: z.string().describe("1 sentence on how much of the work is AI."),
      level: z
        .enum(AI_LEVELS)
        .describe(
          "core: building AI/LLM products or features is the main work. significant: AI features are a real part of the role. minor: AI is a plus or an internal tool. none: no AI work.",
        ),
    })
    .describe("AI relevance of the role itself (a bonus: the candidate is moving toward AI product work)."),
  dealbreakers: z
    .array(z.string())
    .describe(
      "Stated requirements this candidate (remote, based in Baku, Azerbaijan, UTC+4) clearly cannot meet: work authorization or citizenship, security clearance, relocation or office attendance, a location that excludes Azerbaijan, a required language. Quote the requirement briefly. Empty if none. Do not list skill gaps here.",
    ),
  gaps: z
    .array(z.string())
    .describe("Concrete things the candidate lacks for this job, most important first, at most 5. Empty if none."),
  questionsToAsk: z
    .array(z.string())
    .describe("Up to 4 short questions worth asking the employer before applying (unclear hours, scope, stack, pay)."),
});
export type JobScoreOutput = z.infer<typeof JobScoreSchema>;
