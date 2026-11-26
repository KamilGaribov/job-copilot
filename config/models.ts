/**
 * Model routing: which LLM runs which task.
 *
 * Why per-task routing: the tasks have very different shapes. Profile extraction
 * and job normalization are high-volume "read text, fill a schema" jobs where a
 * small fast model is usually good enough. Scoring and cover letters need
 * judgment and careful writing, and they run on far fewer items (top-N after the
 * prefilter), so a stronger model is worth its price there.
 *
 * Every call logs the model that actually served it (llm_calls.model), so evals
 * can compare cost and quality per model instead of guessing.
 *
 * Resolution order for a task's model (first match wins):
 *   1. an explicit override passed by the caller (e.g. `pnpm eval:score --model ...`)
 *   2. the task-specific env var (e.g. LLM_MODEL_JOB_SCORE)
 *   3. the group env var (LLM_MODEL_EXTRACT or LLM_MODEL_REASON)
 *   4. the group default below
 */

export const LLM_MODEL_IDS = [
  "claude-opus-5-5",
  "claude-sonnet-5-5",
  "claude-haiku-5-5",
] as const;
export type LlmModelId = (typeof LLM_MODEL_IDS)[number];

export function isLlmModelId(value: string): value is LlmModelId {
  return (LLM_MODEL_IDS as readonly string[]).includes(value);
}

/** Static capabilities the llm/ module needs to build a valid request per model. */
export interface ModelCapabilities {
  /**
   * Server-side refusal fallback (`fallbacks: "default"`): if a safety classifier
   * declines, the API re-runs the request on another model inside the same call.
   * Claude Haiku 5.5 has no server-side fallback.
   */
  serverSideFallback: boolean;
}

export const MODEL_CAPABILITIES: Record<LlmModelId, ModelCapabilities> = {
  "claude-opus-5-5": { serverSideFallback: true },
  "claude-sonnet-5-5": { serverSideFallback: true },
  "claude-haiku-5-5": { serverSideFallback: false },
};

/** Thinking depth. On current Claude models thinking is adaptive and effort is the only dial. */
export type Effort = "low" | "medium" | "high" | "xhigh" | "max";

export const LLM_TASKS = [
  "profile_extract",
  "job_normalize",
  "job_score",
  "cover_letter",
] as const;
export type LlmTask = (typeof LLM_TASKS)[number];

type TaskGroup = "extract" | "reason";

interface TaskConfig {
  group: TaskGroup;
  /** Env var that overrides the model for this task only. */
  envVar: string;
  effort: Effort;
  /** Upper bound on generated tokens (thinking included). Only generated tokens are billed. */
  maxTokens: number;
}

export const GROUP_DEFAULTS: Record<TaskGroup, { envVar: string; model: LlmModelId }> = {
  // Cheap and fast: high-volume extraction into a fixed schema.
  extract: { envVar: "LLM_MODEL_EXTRACT", model: "claude-haiku-5-5" },
  // Strongest default model: judgment (scoring) and writing (cover letters).
  reason: { envVar: "LLM_MODEL_REASON", model: "claude-opus-5-5" },
};

export const TASKS: Record<LlmTask, TaskConfig> = {
  profile_extract: {
    group: "extract",
    envVar: "LLM_MODEL_PROFILE_EXTRACT",
    // Extraction is mostly copying facts into fields; deeper thinking adds cost, not accuracy.
    effort: "low",
    maxTokens: 16_000,
  },
  job_normalize: {
    group: "extract",
    envVar: "LLM_MODEL_JOB_NORMALIZE",
    effort: "low",
    maxTokens: 16_000,
  },
  job_score: {
    group: "reason",
    envVar: "LLM_MODEL_JOB_SCORE",
    // Medium is the Opus 5.5 default; set explicitly so a model swap does not silently change it.
    effort: "medium",
    maxTokens: 16_000,
  },
  cover_letter: {
    group: "reason",
    envVar: "LLM_MODEL_COVER_LETTER",
    effort: "medium",
    maxTokens: 16_000,
  },
};

export type ModelSource = "override" | "task-env" | "group-env" | "default";

export interface ResolvedTaskModel {
  task: LlmTask;
  model: LlmModelId;
  effort: Effort;
  maxTokens: number;
  /** Where the model choice came from; useful when debugging an eval run. */
  source: ModelSource;
}

type EnvLike = Readonly<Record<string, string | undefined>>;

function pick(value: string | undefined, origin: string): LlmModelId | undefined {
  const trimmed = value?.trim();
  if (!trimmed) return undefined;
  if (!isLlmModelId(trimmed)) {
    // Fail fast: an unknown model would have no price in config/pricing.ts,
    // which would make cost tracking silently wrong.
    throw new Error(
      `${origin} is set to unknown model "${trimmed}". Known models: ${LLM_MODEL_IDS.join(", ")}. ` +
        "Add new models to config/models.ts and config/pricing.ts first.",
    );
  }
  return trimmed;
}

export function resolveTaskModel(
  task: LlmTask,
  env: EnvLike,
  override?: string,
): ResolvedTaskModel {
  const taskConfig = TASKS[task];
  const group = GROUP_DEFAULTS[taskConfig.group];
  const base = { task, effort: taskConfig.effort, maxTokens: taskConfig.maxTokens };

  const fromOverride = pick(override, "Model override");
  if (fromOverride) return { ...base, model: fromOverride, source: "override" };

  const fromTaskEnv = pick(env[taskConfig.envVar], taskConfig.envVar);
  if (fromTaskEnv) return { ...base, model: fromTaskEnv, source: "task-env" };

  const fromGroupEnv = pick(env[group.envVar], group.envVar);
  if (fromGroupEnv) return { ...base, model: fromGroupEnv, source: "group-env" };

  return { ...base, model: group.model, source: "default" };
}
