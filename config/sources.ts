/**
 * How we talk to the job sources: identification, politeness and caching.
 * All sources are public APIs meant for reuse; nothing here scrapes a website.
 */

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/**
 * Priority order: when two sources carry the same posting, the one ingested first is kept
 * as the original. Company boards first (most structured), then job boards, then HN.
 */
export const INGEST_SOURCES = [
  "greenhouse",
  "lever",
  "ashby",
  "himalayas",
  "remotive",
  "remoteok",
  "jobicy",
  "weworkremotely",
  "djinni",
  "hn",
] as const;
export type IngestSource = (typeof INGEST_SOURCES)[number];

/** Names shown in the UI. Remotive and Hacker News must be credited by name wherever their jobs appear. */
export const SOURCE_LABELS: Record<IngestSource | "manual", string> = {
  greenhouse: "Greenhouse",
  lever: "Lever",
  ashby: "Ashby",
  himalayas: "Himalayas",
  remotive: "Remotive",
  remoteok: "Remote OK",
  jobicy: "Jobicy",
  weworkremotely: "We Work Remotely",
  djinni: "Djinni",
  hn: "Hacker News",
  manual: "Pasted by hand",
};

/**
 * Says what the client is without naming the person who runs it. No email, name or
 * personal URL: the User-Agent is sent to every provider on every request.
 */
export const SOURCE_USER_AGENT = "JobCopilot/0.1 (personal job search tool; reads public job board APIs only)";

export const HTTP_SETTINGS = {
  /** At most one request per host per interval, even when sources run in parallel. */
  minIntervalPerHostMs: 1_000,
  timeoutMs: 30_000,
  /** Retries for 429, 5xx, timeouts and network errors, with exponential backoff. */
  maxRetries: 3,
  backoffBaseMs: 1_000,
  /** Upper bound for a server's Retry-After, so one source cannot stall a run. */
  maxRetryAfterMs: 60_000,
  /** Raw responses are cached here (gitignored). */
  cacheDir: ".cache/sources",
} as const;

export interface SourceSettings {
  /** A cached response younger than this is reused instead of fetched. `--fresh` skips it. */
  cacheTtlMs: number;
  /** Hard floor between real requests that even `--fresh` cannot skip (a provider's stated limit). */
  minRefetchMs?: number;
  /** How the source must be credited wherever its jobs are shown. */
  attribution: string;
}

export const SOURCE_SETTINGS: Record<IngestSource, SourceSettings> = {
  greenhouse: { cacheTtlMs: 2 * HOUR, attribution: "Link to the posting on the company's Greenhouse board." },
  lever: { cacheTtlMs: 2 * HOUR, attribution: "Link to the posting on the company's Lever board." },
  ashby: { cacheTtlMs: 2 * HOUR, attribution: "Link to the posting on the company's Ashby board." },
  remotive: {
    cacheTtlMs: 6 * HOUR,
    // Remotive's legal notice: "we advise max. 4 times a day"; excessive requests are blocked.
    minRefetchMs: 6 * HOUR,
    attribution: "Link back to the job's URL on Remotive and name Remotive as the source (required by its API terms).",
  },
  himalayas: {
    cacheTtlMs: 3 * HOUR,
    attribution:
      "Use applicationLink unchanged for Apply and show Himalayas as the source; do not pass jobs on to other boards (API terms).",
  },
  remoteok: {
    cacheTtlMs: 3 * HOUR,
    attribution: "Link back (followed) to the job's URL on Remote OK and name Remote OK as the source (API terms).",
  },
  jobicy: {
    cacheTtlMs: 3 * HOUR,
    // Jobicy's docs: start a new automated pass no more than once per hour.
    minRefetchMs: HOUR,
    attribution: "Credit Jobicy with a direct link; Apply buttons must go to the job URL from the feed (API notice).",
  },
  weworkremotely: { cacheTtlMs: 2 * HOUR, attribution: "Link to the job on We Work Remotely (official RSS feeds)." },
  djinni: { cacheTtlMs: 2 * HOUR, attribution: "Link to the job on Djinni (official RSS feed)." },
  hn: { cacheTtlMs: 3 * HOUR, attribution: "Link to the original comment on Hacker News." },
};

/** Remotive category slug for software jobs. */
export const REMOTIVE_CATEGORY = "software-dev";

/**
 * Himalayas search: one query per keyword, limited to jobs open to applicants in Azerbaijan
 * (worldwide roles included). Pages hold 20 jobs; paging stops at the age limit.
 */
export const HIMALAYAS_SEARCH = {
  country: "AZ",
  queries: ["full stack", "frontend", "react", "typescript", "node", "product engineer", "ai engineer", "software engineer"],
  maxPagesPerQuery: 5,
} as const;

/** Jobicy: the software engineering category, newest first, a few cursor pages. */
export const JOBICY_SEARCH = { industry: "dev", perPage: 100, maxPages: 5 } as const;

/** We Work Remotely category feeds (official RSS). */
export const WWR_CATEGORIES = [
  "remote-full-stack-programming-jobs",
  "remote-front-end-programming-jobs",
  "remote-back-end-programming-jobs",
] as const;

/** Djinni RSS feeds: remote jobs per primary keyword (Djinni's own keyword names). */
export const DJINNI_KEYWORDS = ["Fullstack", "JavaScript", "TypeScript", "Node.js", "React.js", "Python"] as const;

/** The monthly thread is posted by this account; its title starts with this prefix. */
export const HN_HIRING_AUTHOR = "whoishiring";
export const HN_HIRING_TITLE = /^Ask HN: Who is hiring\?/i;
