import { readFileSync } from "node:fs";

/**
 * Source API fixtures. Each file copies the shape of a real response (field names,
 * nesting, encodings, odd types such as string-or-number ids) captured on 2026-12-23,
 * but the companies, people and text are invented: the repo should not redistribute
 * real postings or Hacker News usernames.
 */
export type SourceFixture =
  | "greenhouse-board"
  | "lever-postings"
  | "ashby-board"
  | "remotive-feed"
  | "hn-search"
  | "hn-thread";

export function loadSourceFixture(name: SourceFixture): unknown {
  return JSON.parse(readFileSync(new URL(`./${name}.json`, import.meta.url), "utf8"));
}
