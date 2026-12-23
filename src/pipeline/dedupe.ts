import { createHash } from "node:crypto";

/*
 * Two keys decide whether a posting is already known:
 * 1. Canonical URL: the same link written differently (tracking params, "www.", a
 *    trailing slash, the apply page instead of the posting page). Catches a pasted
 *    link to a job we already ingested.
 * 2. Content hash: the same text under a new id, e.g. a requisition closed and
 *    reopened, or the same post on two boards.
 * Both are exact matches on normalized input. The same job rewritten in different words
 * is a near-duplicate, which needs similarity (embeddings) rather than hashing.
 */

/** Query parameters that only track where a click came from. */
const TRACKING_PARAMS = new Set([
  "gh_src",
  "lever-source",
  "lever-origin",
  "lever-via",
  "source",
  "src",
  "ref",
  "referrer",
  "fbclid",
  "gclid",
  "msclkid",
  "mc_cid",
  "mc_eid",
  "_hsenc",
  "_hsmi",
  "trk",
  "trackingid",
  "refid",
]);

/** Hosts that serve the same postings under another name. */
const HOST_ALIASES: Record<string, string> = {
  "job-boards.greenhouse.io": "boards.greenhouse.io",
  "job-boards.eu.greenhouse.io": "boards.eu.greenhouse.io",
};

/** Path suffixes for the application form of a posting, which is the same job. */
const APPLY_SUFFIXES: Record<string, RegExp> = {
  "jobs.lever.co": /\/apply$/,
  "jobs.eu.lever.co": /\/apply$/,
  "jobs.ashbyhq.com": /\/application$/,
};

export function canonicalizeUrl(input: string | null | undefined): string | null {
  if (!input) return null;
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;

  let host = url.hostname.toLowerCase().replace(/^www\./, "");
  host = HOST_ALIASES[host] ?? host;

  let path = url.pathname.replace(/\/{2,}/g, "/");
  const applySuffix = APPLY_SUFFIXES[host];
  if (applySuffix) path = path.replace(/\/+$/, "").replace(applySuffix, "");
  path = path.replace(/\/+$/, "") || "/";
  // Board tokens and job ids are case-insensitive on the boards we ingest.
  if (host.endsWith("greenhouse.io") || host.endsWith("lever.co") || host === "jobs.ashbyhq.com") {
    path = path.toLowerCase();
  }

  const params = [...url.searchParams.entries()]
    .filter(([key]) => !key.toLowerCase().startsWith("utm_") && !TRACKING_PARAMS.has(key.toLowerCase()))
    .sort(([a, av], [b, bv]) => a.localeCompare(b) || av.localeCompare(bv));
  const query = params.length > 0 ? `?${new URLSearchParams(params).toString()}` : "";

  // http and https serve the same page; the port is kept only when unusual.
  const port = url.port && url.port !== "80" && url.port !== "443" ? `:${url.port}` : "";
  return `https://${host}${port}${path}${query}`;
}

/** Lowercase letters and digits only, single spaces: formatting differences disappear. */
export function normalizeForHash(text: string): string {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

export interface HashableJob {
  title: string | null;
  company: string | null;
  location: string | null;
  description: string;
}

/**
 * sha256 over title, company, location and description. Location is part of the key on
 * purpose: boards often publish one posting per region with the same text ("Remote, US"
 * and "Remote, EMEA"). Those differ in the one thing our filters care about most, so
 * they must stay separate jobs.
 */
export function contentHash(job: HashableJob): string {
  const parts = [job.title, job.company, job.location, job.description].map((part) => normalizeForHash(part ?? ""));
  return createHash("sha256").update(parts.join("\n")).digest("hex");
}
