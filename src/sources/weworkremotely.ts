import { z } from "zod";
import { WWR_CATEGORIES } from "@config/sources";
import { requestOptions, runTargets } from "./board";
import { htmlToText } from "./html";
import type { HttpClient } from "./http";
import { fields, parseDate, parseItems } from "./parse";
import { parseRssItems } from "./rss";
import type { ParseResult, SourceAdapter } from "./types";

/* We Work Remotely publishes one official RSS feed per job category. */
export const wwrFeedUrl = (category: string) => `https://weworkremotely.com/categories/${encodeURIComponent(category)}.rss`;

const text = z.string().nullish();

const WwrItem = z.object({
  /** "Company: Job title". */
  title: z.string().min(1),
  link: z.string().min(1),
  guid: text,
  region: text,
  country: text,
  skills: text,
  category: z.array(z.string()).nullish(),
  type: text,
  description: text,
  pubDate: text,
  expires_at: text,
});

/** Flag emoji are pairs of regional indicator symbols: noise for search and for the LLM. */
const stripFlags = (value: string) =>
  value.replace(/[\u{1F1E6}-\u{1F1FF}]/gu, "").replace(/\s+/g, " ").replace(/\s+,/g, ",").trim();

export function parseWwrFeed(xml: string): ParseResult {
  return parseItems(parseRssItems(xml), WwrItem, (item, raw) => {
    const separator = item.title.indexOf(": ");
    const company = separator > 0 ? item.title.slice(0, separator).trim() : null;
    const title = separator > 0 ? item.title.slice(separator + 2).trim() : item.title.trim();
    return {
      source: "weworkremotely",
      externalId: item.guid || item.link,
      url: item.link,
      title,
      company,
      location: item.region?.trim() || null,
      postedAt: parseDate(item.pubDate),
      description: htmlToText(item.description ?? ""),
      sourceFields: fields({
        Countries: item.country ? stripFlags(item.country) : null,
        "Job type": item.type,
        Skills: item.skills,
        Expires: item.expires_at,
      }),
      payload: raw,
    };
  });
}

export function createWwrSource(categories: readonly string[] = WWR_CATEGORIES): SourceAdapter {
  return {
    source: "weworkremotely",
    fetchJobs: (http: HttpClient) =>
      runTargets("weworkremotely", categories, (category) => category, async (category) => {
        const { body, fromCache } = await http.getText(wwrFeedUrl(category), requestOptions("weworkremotely", `weworkremotely/${category}`));
        const parsed = parseWwrFeed(body);
        return { jobs: parsed.jobs, invalid: parsed.invalid.length, fromCache };
      }),
  };
}
