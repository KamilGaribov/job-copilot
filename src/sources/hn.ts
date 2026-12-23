import { z } from "zod";
import { HN_HIRING_AUTHOR, HN_HIRING_TITLE, SOURCE_SETTINGS } from "@config/sources";
import { firstLine, htmlToText } from "./html";
import type { HttpClient } from "./http";
import { fields, parseDate, parseEnvelope, parseItems, SourceId } from "./parse";
import type { ParseResult, SourceAdapter, SourceRun } from "./types";

/*
 * Hacker News "Ask HN: Who is hiring?" is a monthly thread where every top-level comment
 * is one job post. We use the Algolia HN API (https://hn.algolia.com/api): one search to
 * find the newest thread, then one request for the whole comment tree. The official
 * Firebase API would need one request per comment (hundreds per thread).
 */
export const hnSearchUrl = () =>
  `https://hn.algolia.com/api/v1/search_by_date?tags=story,author_${HN_HIRING_AUTHOR}&hitsPerPage=10`;
export const hnItemUrl = (id: string) => `https://hn.algolia.com/api/v1/items/${encodeURIComponent(id)}`;
export const hnCommentUrl = (id: string) => `https://news.ycombinator.com/item?id=${encodeURIComponent(id)}`;

const HnSearch = z.object({
  hits: z.array(
    z.object({
      objectID: z.string(),
      title: z.string().nullish(),
      author: z.string().nullish(),
      created_at_i: z.number(),
    }),
  ),
});

export interface HnThreadRef {
  id: string;
  title: string;
}

/** The newest "Who is hiring?" thread. The same account also posts "Who wants to be hired?" threads. */
export function findHiringThread(body: unknown): HnThreadRef | null {
  const { hits } = parseEnvelope(HnSearch, body, "HN search");
  const thread = hits
    .filter((hit) => hit.author === HN_HIRING_AUTHOR && HN_HIRING_TITLE.test(hit.title ?? ""))
    .sort((a, b) => b.created_at_i - a.created_at_i)[0];
  return thread ? { id: thread.objectID, title: thread.title ?? "" } : null;
}

const HnThread = z.object({
  id: SourceId,
  title: z.string().nullish(),
  children: z.array(z.unknown()),
});

const HnComment = z.object({
  id: SourceId,
  type: z.string(),
  /** HTML. Null for deleted comments. */
  text: z.string().nullish(),
  author: z.string().nullish(),
  created_at: z.string().nullish(),
  children: z.array(z.unknown()).nullish(),
});

/**
 * Top-level comments shorter than this are not job posts (seen in real threads: ".",
 * a bare city name). A real post names a company, a role and a location at the least.
 */
const MIN_POST_CHARS = 40;

/** Top-level comments are job posts; replies under them are discussion and are ignored. */
export function parseHiringThread(body: unknown): ParseResult {
  const thread = parseEnvelope(HnThread, body, "HN thread");
  return parseItems(thread.children, HnComment, (comment, raw) => {
    if (comment.type !== "comment" || !comment.text) return null;
    const description = htmlToText(comment.text);
    if (description.length < MIN_POST_CHARS) return null;
    // By convention the first line reads "Company | Role | Location | REMOTE | ...".
    // A heuristic for display only: the LLM extracts the real fields in Milestone 4.
    const headline = firstLine(description);
    const segments = headline?.split("|").map((segment) => segment.trim()) ?? [];
    const company = segments.length > 1 && segments[0] ? segments[0].slice(0, 120) : null;
    return {
      source: "hn",
      externalId: comment.id,
      url: hnCommentUrl(comment.id),
      title: headline,
      company,
      location: null,
      postedAt: parseDate(comment.created_at),
      description,
      sourceFields: fields({ Thread: thread.title }),
      payload: withoutReplies(raw),
    };
  });
}

/** Keep the post, not the replies under it, so the stored payload stays small. */
function withoutReplies(raw: unknown): unknown {
  if (typeof raw !== "object" || raw === null) return raw;
  return Object.fromEntries(Object.entries(raw).filter(([key]) => key !== "children"));
}

export function createHnSource(): SourceAdapter {
  const settings = SOURCE_SETTINGS.hn;
  const cacheOptions = { ttlMs: settings.cacheTtlMs, minRefetchMs: settings.minRefetchMs };
  return {
    source: "hn",
    async fetchJobs(http: HttpClient): Promise<SourceRun> {
      const run: SourceRun = { source: "hn", jobs: [], targets: [] };
      let target = "who-is-hiring";
      try {
        const search = await http.getJson(hnSearchUrl(), { cacheKey: "hn/search", ...cacheOptions });
        const thread = findHiringThread(search.body);
        if (!thread) throw new Error("No 'Who is hiring?' thread found");
        target = thread.title;
        const tree = await http.getJson(hnItemUrl(thread.id), { cacheKey: `hn/item-${thread.id}`, ...cacheOptions });
        const result = parseHiringThread(tree.body);
        run.jobs = result.jobs;
        run.targets.push({
          target,
          jobs: result.jobs.length,
          invalid: result.invalid.length,
          fromCache: tree.fromCache,
          error: null,
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        run.targets.push({ target, jobs: 0, invalid: 0, fromCache: false, error: message });
      }
      return run;
    },
  };
}
