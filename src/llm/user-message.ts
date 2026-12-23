import Anthropic from "@anthropic-ai/sdk";
import { LlmError, LlmRefusalError, LlmSchemaError, LlmTruncatedError } from "./errors";

/**
 * A message for the UI when an LLM call fails, or null when the error is not an LLM
 * or API error (the caller logs those). `subject` names what was being read: "this CV".
 */
export function llmErrorMessage(error: unknown, subject: string): string | null {
  if (error instanceof LlmRefusalError) return `The model declined to process ${subject}. Try again or check the text.`;
  if (error instanceof LlmTruncatedError) return `${capitalize(subject)} is too long for one call. Try a shorter version.`;
  if (error instanceof LlmSchemaError) return "The model returned an invalid answer. Please try again.";
  if (error instanceof LlmError) return error.message;
  if (error instanceof Anthropic.AuthenticationError) return "The Anthropic API key is missing or invalid (.env).";
  if (error instanceof Anthropic.RateLimitError) return "Anthropic rate limit reached. Wait a minute and retry.";
  if (error instanceof Anthropic.APIError) return `Anthropic API error${error.status ? ` (${error.status})` : ""}.`;
  return null;
}

const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
