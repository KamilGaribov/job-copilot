import { XMLParser } from "fast-xml-parser";

/*
 * RSS is a syndication format: publishing a feed is an invitation to read it with a
 * program. We read only the fields we need and keep values as strings (no number guessing).
 * The parser does not fetch external entities or DTDs.
 */
const parser = new XMLParser({
  ignoreAttributes: true,
  parseTagValue: false,
  processEntities: true,
  trimValues: true,
  // A feed with one item would otherwise give an object instead of a list.
  isArray: (name, jpath) => jpath === "rss.channel.item" || name === "category",
});

/** The <item> elements of an RSS 2.0 feed, as plain objects. */
export function parseRssItems(xml: string): unknown[] {
  let doc: unknown;
  try {
    doc = parser.parse(xml);
  } catch (error) {
    throw new Error(`Feed is not valid XML: ${error instanceof Error ? error.message : String(error)}`);
  }
  const channel = (doc as { rss?: { channel?: { item?: unknown } } } | null)?.rss?.channel;
  if (!channel || typeof channel !== "object") throw new Error("Feed is not RSS 2.0 (no rss/channel)");
  return Array.isArray(channel.item) ? channel.item : [];
}
