/*
 * Typed errors for the ways a structured LLM call can fail after the HTTP call itself
 * succeeded. Messages never include prompt or output text: they end up in logs and
 * in llm_calls.error, and the prompt may contain my CV.
 */

export class LlmError extends Error {
  override name = "LlmError";
}

/** A safety classifier declined the request (stop_reason "refusal"). Retrying the same input will not help. */
export class LlmRefusalError extends LlmError {
  override name = "LlmRefusalError";
  constructor(readonly category: string | null) {
    super(`The model declined the request${category ? ` (category: ${category})` : ""}.`);
  }
}

/** Output hit max_tokens, so the JSON is cut off. Raise the task's maxTokens or shorten the input. */
export class LlmTruncatedError extends LlmError {
  override name = "LlmTruncatedError";
  constructor() {
    super("The model output was cut off at max_tokens.");
  }
}

/** Any other stop reason we do not expect for a single structured call. */
export class LlmUnexpectedStopError extends LlmError {
  override name = "LlmUnexpectedStopError";
  constructor(readonly stopReason: string | null) {
    super(`Unexpected stop reason: ${stopReason ?? "none"}.`);
  }
}

/** Output was not valid JSON or failed Zod validation (e.g. a number above its cap). */
export class LlmSchemaError extends LlmError {
  override name = "LlmSchemaError";
  constructor(readonly issues: string[]) {
    super(`Structured output failed validation: ${issues.slice(0, 5).join("; ")}`);
  }
}

/** Short, content-free description of any error, for llm_calls.error. */
export function describeError(error: unknown): string {
  const text = error instanceof Error ? `${error.name}: ${error.message}` : "Unknown error";
  return text.length > 500 ? `${text.slice(0, 497)}...` : text;
}
