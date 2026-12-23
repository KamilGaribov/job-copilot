/**
 * Applications, cover letters and follow-ups (Milestone 6).
 */

/** A follow-up date is suggested this many days after applying, if none is set. */
export const FOLLOW_UP_AFTER_DAYS = 7;

/** Follow-up reminders apply to these statuses; a rejected or archived application needs none. */
export const FOLLOW_UP_STATUSES = ["applied", "interview", "offer"] as const;

export const COVER_LETTER = {
  /** Spec 7.6: at most 180 words. */
  maxWords: 180,
  /** A draft that fails the code checks is written once more with the problems listed, then kept with a warning. */
  maxAttempts: 2,
  /** A letter that cites fewer distinct CV items than this is too generic to send. */
  minCitedItems: 2,
  /** CV highlights kept from the model's answer. */
  maxHighlights: 4,
} as const;

/**
 * Phrases that make a letter read as generic. A draft containing one fails the check and
 * is rewritten. Lowercase; matched case-insensitively as substrings.
 */
export const CLICHES: readonly string[] = [
  "i am writing to",
  "i'm writing to",
  "passionate about",
  "excited to apply",
  "thrilled to",
  "team player",
  "hit the ground running",
  "fast-paced environment",
  "synergy",
  "go-getter",
  "think outside the box",
  "results-driven",
  "detail-oriented",
  "perfect fit",
  "dream job",
  "proven track record",
  "unique blend",
  "look no further",
  "rockstar",
  "ninja",
];

/**
 * Postings that mention a cover letter, motivation letter or a "why us" answer. Plain
 * alternation, so the same pattern works in JavaScript and in Postgres (`~*`). A mention
 * is not always a request ("no cover letter needed"), so the UI says "mentions".
 */
export const COVER_LETTER_MENTION_PATTERN =
  "cover(ing)? letter|motivation(al)? letter|letter of motivation|why (do )?you want to (join|work)";
