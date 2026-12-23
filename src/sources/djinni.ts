import { z } from "zod";
import { DJINNI_KEYWORDS } from "@config/sources";
import { requestOptions, runTargets } from "./board";
import { htmlToText } from "./html";
import type { HttpClient } from "./http";
import { fields, joinNonEmpty, parseDate, parseItems } from "./parse";
import { parseRssItems } from "./rss";
import type { ParseResult, SourceAdapter } from "./types";

/*
 * Djinni's official RSS feed (djinni.co/jobs/rss/), filtered to remote jobs per primary
 * keyword. Many Djinni postings limit candidate countries or pay less than our minimum;
 * the filters in Milestone 4 handle that from the text.
 */
export const djinniFeedUrl = (keyword: string) =>
  `https://djinni.co/jobs/rss/?primary_keyword=${encodeURIComponent(keyword)}&employment=remote`;

const DjinniItem = z.object({
  title: z.string().min(1),
  link: z.string().min(1),
  guid: z.string().nullish(),
  description: z.string().nullish(),
  pubDate: z.string().nullish(),
  category: z.array(z.string()).nullish(),
});

/** The numeric job id from a link like https://djinni.co/jobs/863135-frontend-engineer/. */
const jobIdFrom = (link: string) => /\/jobs\/(\d+)/.exec(link)?.[1] ?? null;

export function parseDjinniFeed(xml: string): ParseResult {
  return parseItems(parseRssItems(xml), DjinniItem, (item, raw) => ({
    source: "djinni",
    externalId: jobIdFrom(item.link) ?? item.guid ?? item.link,
    url: item.link,
    title: item.title.trim(),
    // The feed has no company field; the normalizer reads it from the description when stated.
    company: null,
    location: null,
    postedAt: parseDate(item.pubDate),
    description: htmlToText(item.description ?? ""),
    sourceFields: fields({
      Keywords: joinNonEmpty(item.category ?? [], ", "),
      "Feed filter": "remote",
    }),
    payload: raw,
  }));
}

export function createDjinniSource(keywords: readonly string[] = DJINNI_KEYWORDS): SourceAdapter {
  return {
    source: "djinni",
    fetchJobs: (http: HttpClient) =>
      runTargets("djinni", keywords, (keyword) => keyword, async (keyword) => {
        const cacheKey = `djinni/${keyword.replace(/\W+/g, "-")}`;
        const { body, fromCache } = await http.getText(djinniFeedUrl(keyword), requestOptions("djinni", cacheKey));
        const parsed = parseDjinniFeed(body);
        return { jobs: parsed.jobs, invalid: parsed.invalid.length, fromCache };
      }),
  };
}
