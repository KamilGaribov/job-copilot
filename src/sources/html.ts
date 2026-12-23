import { decodeHTML } from "entities";

/**
 * Job descriptions arrive as HTML. We turn them into plain text once, at ingest:
 * - the LLM reads text, and markup only adds tokens (the description is the largest
 *   part of every normalization and scoring prompt);
 * - the UI shows text, never source HTML, so a posting cannot inject markup or scripts
 *   into the app.
 *
 * This is a small converter for job-board HTML (paragraphs, lists, links), not a
 * general HTML renderer. Unknown tags are dropped and their text is kept.
 */
export function htmlToText(html: string): string {
  const withoutMarkup = html
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(script|style|head|template)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, "")
    .replace(/<a\b[^>]*>([\s\S]*?)<\/a\s*>/gi, (tag: string, inner: string) => linkText(tag, inner))
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<li\b[^>]*>/gi, "\n- ")
    .replace(/<\/li\s*>/gi, "\n")
    .replace(/<\/?(p|div|h[1-6]|ul|ol|tr|table|section|article|header|footer|blockquote|pre|hr)\b[^>]*>/gi, "\n\n")
    .replace(/<[^>]*>/g, "");

  return (
    tidyText(decodeHTML(withoutMarkup))
      // "<li><p>Text</p></li>" leaves the bullet on its own line: join it to its text.
      .replace(/^-\n+(?=\S)/gm, "- ")
      // Newlines between <li> tags in the source would leave blank lines inside a list.
      .replace(/^(- .*)\n\n(?=- )/gm, "$1\n")
  );
}

/** Greenhouse sends its HTML entity-encoded ("&lt;p&gt;"): decode once to get the HTML. */
export function encodedHtmlToText(encoded: string): string {
  return htmlToText(decodeHTML(encoded));
}

/**
 * Keep a link's target when the visible text does not show it: an "Apply here" link in
 * a Hacker News post is often the only way to apply. Hacker News also shortens long
 * URLs in the visible text ("https://example.com/careers/sen..."), so prefer the href.
 * Returns HTML-escaped text, because the caller decodes entities once at the end.
 */
function linkText(tag: string, inner: string): string {
  const label = tidyText(decodeHTML(inner.replace(/<[^>]*>/g, "")));
  const href = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag);
  const target = href ? decodeHTML(href[1] ?? href[2] ?? "").trim() : "";
  if (!/^(https?:|mailto:)/i.test(target)) return escapeText(label);

  const shownTarget = target.replace(/^mailto:/i, "");
  const shortened = label.replace(/(\.\.\.|…)$/, "");
  const labelShowsTarget = label === shownTarget || (shortened !== label && shownTarget.startsWith(shortened));
  if (!label || labelShowsTarget) return escapeText(shownTarget);
  return escapeText(`${label} (${shownTarget})`);
}

function escapeText(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** Normalize line endings and spaces; keep paragraph breaks (at most one blank line). */
export function tidyText(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/[\u00a0\t\f\v ]+/g, " ")
    .split("\n")
    .map((line) => line.trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** The first non-empty line of a text, cut to a length that fits a title column. */
export function firstLine(text: string, maxLength = 200): string | null {
  const line = text.split("\n").find((candidate) => candidate.trim() !== "");
  if (!line) return null;
  const trimmed = line.trim();
  return trimmed.length > maxLength ? `${trimmed.slice(0, maxLength - 1)}…` : trimmed;
}
