import { z } from "zod";
import { LLM_MODEL_IDS } from "@config/models";

/** Treat `FOO=` (empty) the same as unset, so .env templates can leave keys blank. */
const optionalString = z.preprocess(
  (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
  z.string().min(1).optional(),
);

const optionalModel = z.preprocess(
  (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
  z.enum(LLM_MODEL_IDS).optional(),
);

export const EnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),

  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),

  // Optional: the Anthropic SDK also resolves credentials from `ant auth login` profiles.
  ANTHROPIC_API_KEY: optionalString,
  // Needed only when embeddings are computed (Milestone 2+).
  OPENAI_API_KEY: optionalString,
  /** Optional: a free Himalayas key raises its rate limits (the API works without one). */
  HIMALAYAS_API_KEY: optionalString,

  // Model routing, see config/models.ts. Group vars first, then per-task overrides.
  LLM_MODEL_EXTRACT: optionalModel,
  LLM_MODEL_REASON: optionalModel,
  LLM_MODEL_PROFILE_EXTRACT: optionalModel,
  LLM_MODEL_JOB_NORMALIZE: optionalModel,
  LLM_MODEL_JOB_SCORE: optionalModel,
  LLM_MODEL_COVER_LETTER: optionalModel,

  // Server-side refusal fallback for models that support it.
  LLM_REFUSAL_FALLBACK: z.enum(["on", "off"]).default("on"),
});

export type Env = z.infer<typeof EnvSchema>;

/** Pure parser, used by tests. Error messages name the variable, never its value. */
export function parseEnv(source: Readonly<Record<string, string | undefined>>): Env {
  const result = EnvSchema.safeParse(source);
  if (!result.success) {
    throw new Error(`Invalid environment configuration:\n${z.prettifyError(result.error)}`);
  }
  return result.data;
}

let cached: Env | undefined;

/**
 * Parsed lazily on first use rather than at import time, so `next build` and
 * unit tests that never touch the database do not need a full .env.
 */
export function getEnv(): Env {
  cached ??= parseEnv(process.env);
  return cached;
}
