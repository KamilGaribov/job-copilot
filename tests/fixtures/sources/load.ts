import { readFileSync } from "node:fs";
import type { GetJsonOptions, HttpClient } from "../../../src/sources/http";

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
  | "hn-thread"
  | "himalayas-search"
  | "remoteok-feed"
  | "jobicy-page";

export type XmlFixture = "wwr-feed" | "djinni-feed";

export function loadSourceFixture(name: SourceFixture): unknown {
  return JSON.parse(readFileSync(new URL(`./${name}.json`, import.meta.url), "utf8"));
}

export function loadXmlFixture(name: XmlFixture): string {
  return readFileSync(new URL(`./${name}.xml`, import.meta.url), "utf8");
}

/** For fakes that should never be asked for text. */
export async function unexpectedText(): Promise<never> {
  throw new Error("getText was not expected in this test");
}

/** A fake HttpClient that answers every request with `respond` and records the calls. */
export function fakeHttp(
  respond: (url: string, options: GetJsonOptions) => unknown,
  fromCache = false,
): HttpClient & { calls: { url: string; options: GetJsonOptions }[] } {
  const calls: { url: string; options: GetJsonOptions }[] = [];
  const handle = async (url: string, options: GetJsonOptions) => {
    calls.push({ url, options });
    return { body: await respond(url, options), fromCache };
  };
  return {
    calls,
    getJson: handle,
    async getText(url, options) {
      const { body } = await handle(url, options);
      return { body: String(body), fromCache };
    },
  };
}
