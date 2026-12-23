import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { HTTP_SETTINGS, SOURCE_USER_AGENT } from "@config/sources";

/**
 * The only way the sources reach the network. It is polite by construction: one
 * descriptive User-Agent, at most one request per host per interval, backoff on 429/5xx,
 * and a response cache so re-running ingest does not hit the providers again.
 */
export interface HttpClient {
  getJson(url: string, options: GetJsonOptions): Promise<JsonResponse>;
  /** For RSS and other non-JSON feeds: the body as text. */
  getText(url: string, options: GetJsonOptions): Promise<TextResponse>;
}

export interface GetJsonOptions {
  /** Cache file name, e.g. "greenhouse/gitlab". */
  cacheKey: string;
  /** A cached response younger than this is used instead of a request. */
  ttlMs: number;
  /** A floor between real requests that `fresh` cannot skip (a provider's stated limit). */
  minRefetchMs?: number;
  /** Extra request headers, e.g. an optional API key. Never part of the cache key. */
  headers?: Record<string, string>;
}

export interface JsonResponse {
  body: unknown;
  fromCache: boolean;
}

export interface TextResponse {
  body: string;
  fromCache: boolean;
}

export interface CacheEntry {
  url: string;
  /** Epoch milliseconds. */
  fetchedAt: number;
  body: unknown;
}

export interface ResponseCache {
  get(key: string): Promise<CacheEntry | null>;
  set(key: string, entry: CacheEntry): Promise<void>;
}

export class SourceHttpError extends Error {
  override readonly name = "SourceHttpError";
  constructor(
    message: string,
    readonly url: string,
    readonly status: number | null,
  ) {
    super(message);
  }
}

export interface HttpClientOptions {
  fetch?: typeof fetch;
  cache?: ResponseCache | null;
  /** Ignore cached responses younger than their TTL (still respects `minRefetchMs`). */
  fresh?: boolean;
  userAgent?: string;
  minIntervalPerHostMs?: number;
  timeoutMs?: number;
  maxRetries?: number;
  backoffBaseMs?: number;
  maxRetryAfterMs?: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  random?: () => number;
}

const RETRYABLE_STATUS = new Set([408, 425, 429, 500, 502, 503, 504]);

export function createHttpClient(options: HttpClientOptions = {}): HttpClient {
  const fetchFn = options.fetch ?? globalThis.fetch;
  const cache = options.cache ?? null;
  const userAgent = options.userAgent ?? SOURCE_USER_AGENT;
  const minInterval = options.minIntervalPerHostMs ?? HTTP_SETTINGS.minIntervalPerHostMs;
  const timeoutMs = options.timeoutMs ?? HTTP_SETTINGS.timeoutMs;
  const maxRetries = options.maxRetries ?? HTTP_SETTINGS.maxRetries;
  const backoffBaseMs = options.backoffBaseMs ?? HTTP_SETTINGS.backoffBaseMs;
  const maxRetryAfterMs = options.maxRetryAfterMs ?? HTTP_SETTINGS.maxRetryAfterMs;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const now = options.now ?? Date.now;
  const random = options.random ?? Math.random;

  // Next free request slot per host. Slots are reserved synchronously, so parallel
  // callers queue up instead of all firing at once.
  const nextSlot = new Map<string, number>();

  async function waitForSlot(host: string): Promise<void> {
    const current = now();
    const slot = Math.max(current, nextSlot.get(host) ?? 0);
    nextSlot.set(host, slot + minInterval);
    if (slot > current) await sleep(slot - current);
  }

  type Attempt =
    | { ok: true; body: unknown }
    | { ok: false; error: SourceHttpError; retryable: boolean; retryAfterMs: number | null };

  async function attemptOnce(url: string, format: "json" | "text", extraHeaders: Record<string, string>): Promise<Attempt> {
    const failed = (message: string, status: number | null, retryable: boolean, retryAfterMs: number | null = null) =>
      ({ ok: false, error: new SourceHttpError(message, url, status), retryable, retryAfterMs }) as const;
    try {
      const response = await fetchFn(url, {
        headers: {
          ...extraHeaders,
          "User-Agent": userAgent,
          Accept: format === "json" ? "application/json" : "application/rss+xml, application/xml, text/xml, */*",
        },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!response.ok) {
        await response.body?.cancel();
        const retryAfter = parseRetryAfter(response.headers.get("retry-after"), now());
        return failed(`HTTP ${response.status}`, response.status, RETRYABLE_STATUS.has(response.status), retryAfter);
      }
      try {
        return { ok: true, body: format === "json" ? await response.json() : await response.text() };
      } catch (error) {
        // A body that is not JSON will not become JSON on retry; a dropped connection might.
        if (error instanceof SyntaxError) return failed("Response is not valid JSON", response.status, false);
        throw error;
      }
    } catch (error) {
      // Timeouts and network errors: worth another try.
      return failed(error instanceof Error ? `${error.name}: ${error.message}` : "Network error", null, true);
    }
  }

  async function request(url: string, format: "json" | "text", headers: Record<string, string>): Promise<unknown> {
    const host = new URL(url).host;
    for (let attempt = 0; ; attempt += 1) {
      await waitForSlot(host);
      const result = await attemptOnce(url, format, headers);
      if (result.ok) return result.body;
      if (!result.retryable || attempt >= maxRetries) throw result.error;
      const backoff = backoffBaseMs * 2 ** attempt + Math.floor(random() * 250);
      await sleep(Math.min(Math.max(result.retryAfterMs ?? 0, backoff), maxRetryAfterMs));
    }
  }

  async function get(url: string, format: "json" | "text", { cacheKey, ttlMs, minRefetchMs = 0, headers = {} }: GetJsonOptions) {
    const cached = cache ? await cache.get(cacheKey) : null;
    if (cached) {
      const age = now() - cached.fetchedAt;
      const reusable = age < minRefetchMs || (!options.fresh && age < ttlMs);
      if (reusable) return { body: cached.body, fromCache: true };
    }
    const body = await request(url, format, headers);
    await cache?.set(cacheKey, { url, fetchedAt: now(), body });
    return { body, fromCache: false };
  }

  return {
    getJson: (url, getOptions) => get(url, "json", getOptions),
    async getText(url, getOptions) {
      const { body, fromCache } = await get(url, "text", getOptions);
      if (typeof body !== "string") throw new SourceHttpError("Cached response is not text", url, null);
      return { body, fromCache };
    },
  };
}

/** Retry-After is either seconds or an HTTP date. */
export function parseRetryAfter(value: string | null, nowMs: number): number | null {
  if (!value) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000;
  const date = Date.parse(value);
  return Number.isNaN(date) ? null : Math.max(0, date - nowMs);
}

/** Cache in plain JSON files, one per key, so a response can be inspected by hand. */
export function createFileCache(dir: string = HTTP_SETTINGS.cacheDir): ResponseCache {
  const pathFor = (key: string) =>
    join(dir, ...key.split("/").map((segment) => segment.replace(/[^a-zA-Z0-9._-]/g, "_"))) + ".json";

  return {
    async get(key) {
      try {
        const entry = JSON.parse(await readFile(pathFor(key), "utf8")) as Partial<CacheEntry>;
        return typeof entry.fetchedAt === "number" && typeof entry.url === "string"
          ? { url: entry.url, fetchedAt: entry.fetchedAt, body: entry.body }
          : null;
      } catch {
        return null;
      }
    },
    async set(key, entry) {
      const path = pathFor(key);
      await mkdir(dirname(path), { recursive: true });
      // Write then rename, so an interrupted run never leaves a half-written cache file.
      const tmp = `${path}.${process.pid}.tmp`;
      await writeFile(tmp, JSON.stringify(entry));
      await rename(tmp, path);
    },
  };
}
