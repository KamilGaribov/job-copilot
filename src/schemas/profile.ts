import { z } from "zod";

/*
 * The schema is sent to the model as a JSON schema (structured outputs), so the
 * .describe() texts are part of the prompt: they tell the model what each field means.
 */

export const AchievementSchema = z.object({
  text: z
    .string()
    .describe(
      "One accomplishment or responsibility, understandable on its own. Keep the CV wording and every number exactly as written.",
    ),
  context: z
    .string()
    .nullable()
    .describe("Role and company it belongs to, e.g. 'Senior Full-Stack Engineer at Acme (2022–2024)'. null if unclear."),
  skills: z
    .array(z.string())
    .describe("Technologies or skills this specific item names or clearly shows. Empty if none."),
});
export type Achievement = z.infer<typeof AchievementSchema>;

export const ProfileSchema = z.object({
  yearsExperience: z
    .number()
    .min(0)
    .max(60)
    .nullable()
    .describe("Total years of professional experience, stated or computed from employment dates. null if unknown."),
  titles: z.array(z.string()).describe("Job titles held or targeted, most recent first."),
  coreSkills: z
    .array(z.string())
    .describe("Main engineering technologies: languages, frameworks, databases, cloud, tooling."),
  aiSkills: z
    .array(z.string())
    .describe("AI/ML/LLM-specific skills only, e.g. RAG, embeddings, prompt engineering, LLM APIs."),
  achievements: z.array(AchievementSchema).min(1).describe("One entry per CV bullet or distinct accomplishment, in CV order."),
});
export type Profile = z.infer<typeof ProfileSchema>;

/** The editable part of the profile shown on /profile; achievements live in profile_items. */
export const ProfileSummarySchema = ProfileSchema.omit({ achievements: true });
export type ProfileSummary = z.infer<typeof ProfileSummarySchema>;

/**
 * How the candidate wants to be presented, in their own words. Not extracted from the
 * CV and not a source of facts: scoring reads it for fit (target roles, the kind of
 * work wanted), and cover letters use it for angle and tone, while every factual claim
 * still has to cite a profile item.
 */
export const PositioningSchema = z.object({
  aboutMe: z.string().max(4_000),
  targetRoles: z.array(z.string().max(100)).max(20),
  goals: z.string().max(2_000),
});
export type Positioning = z.infer<typeof PositioningSchema>;
