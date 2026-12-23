/**
 * Postings come from third parties, and so do their URLs. Only http(s) URLs are ever
 * rendered as links or redirected to: a "javascript:" or "data:" URL would run in the
 * app's origin.
 */
export function safeExternalUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : null;
  } catch {
    return null;
  }
}
