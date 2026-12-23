import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { SOURCE_USER_AGENT } from "@config/sources";
import { createFileCache, createHttpClient, parseRetryAfter, SourceHttpError, type CacheEntry, type ResponseCache } from "./http";

const json = (body: unknown, init: ResponseInit = {}) => new Response(JSON.stringify(body), { status: 200, ...init });

function memoryCache(initial: Record<string, CacheEntry> = {}): ResponseCache & { store: Map<string, CacheEntry> } {
  const store = new Map(Object.entries(initial));
  return {
    store,
    async get(key) {
      return store.get(key) ?? null;
    },
    async set(key, entry) {
      store.set(key, entry);
    },
  };
}

function setup(responses: (Response | Error)[], options: Parameters<typeof createHttpClient>[0] = {}) {
  const fetch = vi.fn<typeof globalThis.fetch>(async () => {
    const next = responses.shift();
    if (!next) throw new Error("no more responses");
    if (next instanceof Error) throw next;
    return next;
  });
  // A fake clock that moves only when the client sleeps.
  let clock = 1_000_000;
  const sleeps: number[] = [];
  const client = createHttpClient({
    fetch,
    sleep: async (ms) => {
      sleeps.push(ms);
      clock += ms;
    },
    now: () => clock,
    random: () => 0,
    ...options,
  });
  return { client, fetch, sleeps };
}

const opts = { cacheKey: "test/a", ttlMs: 60_000 };

describe("createHttpClient", () => {
  it("identifies itself with the descriptive User-Agent", async () => {
    const { client, fetch } = setup([json({ ok: true })]);
    await expect(client.getJson("https://api.example.com/a", opts)).resolves.toEqual({ body: { ok: true }, fromCache: false });
    const headers = fetch.mock.calls[0]?.[1]?.headers as Record<string, string>;
    expect(headers["User-Agent"]).toBe(SOURCE_USER_AGENT);
    expect(SOURCE_USER_AGENT).not.toMatch(/@|https?:/);
  });

  it("reuses a cached response within its TTL and refetches after it", async () => {
    const cache = memoryCache({ "test/a": { url: "u", fetchedAt: 1_000_000 - 30_000, body: { cached: true } } });
    const { client, fetch } = setup([json({ fresh: true })], { cache });
    await expect(client.getJson("https://api.example.com/a", opts)).resolves.toEqual({ body: { cached: true }, fromCache: true });
    await expect(client.getJson("https://api.example.com/a", { ...opts, ttlMs: 10_000 })).resolves.toEqual({
      body: { fresh: true },
      fromCache: false,
    });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(cache.store.get("test/a")).toMatchObject({ body: { fresh: true }, fetchedAt: 1_000_000 });
  });

  it("skips the TTL when fresh, but never the provider's refetch floor", async () => {
    const cache = memoryCache({ "test/a": { url: "u", fetchedAt: 1_000_000 - 30_000, body: { cached: true } } });
    const { client, fetch } = setup([json({ fresh: true })], { cache, fresh: true });
    const floor = await client.getJson("https://api.example.com/a", { ...opts, minRefetchMs: 60_000 });
    expect(floor.fromCache).toBe(true);
    const fresh = await client.getJson("https://api.example.com/a", opts);
    expect(fresh).toEqual({ body: { fresh: true }, fromCache: false });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("retries 5xx with exponential backoff", async () => {
    const { client, fetch, sleeps } = setup([new Response("", { status: 503 }), new Response("", { status: 502 }), json([1])]);
    await expect(client.getJson("https://api.example.com/a", opts)).resolves.toEqual({ body: [1], fromCache: false });
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(sleeps).toEqual([1_000, 2_000]);
  });

  it("waits as long as Retry-After asks on 429, within a cap", async () => {
    const { client, sleeps } = setup([new Response("", { status: 429, headers: { "retry-after": "5" } }), json({})]);
    await client.getJson("https://api.example.com/a", opts);
    expect(sleeps).toEqual([5_000]);

    const capped = setup([new Response("", { status: 429, headers: { "retry-after": "3600" } }), json({})], {
      maxRetryAfterMs: 60_000,
    });
    await capped.client.getJson("https://api.example.com/a", opts);
    expect(capped.sleeps).toEqual([60_000]);
  });

  it("does not retry a 404 (a wrong board token stays wrong)", async () => {
    const { client, fetch } = setup([new Response("", { status: 404 })]);
    const error = await client.getJson("https://api.example.com/a", opts).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(SourceHttpError);
    expect(error).toMatchObject({ status: 404, message: "HTTP 404" });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("retries network errors, then gives up after maxRetries", async () => {
    const failures = Array.from({ length: 4 }, () => new TypeError("fetch failed"));
    const { client, fetch } = setup(failures, { maxRetries: 3 });
    await expect(client.getJson("https://api.example.com/a", opts)).rejects.toThrow("TypeError: fetch failed");
    expect(fetch).toHaveBeenCalledTimes(4);
  });

  it("does not retry a body that is not JSON", async () => {
    const { client, fetch } = setup([new Response("<html>maintenance</html>", { status: 200 })]);
    await expect(client.getJson("https://api.example.com/a", opts)).rejects.toThrow("Response is not valid JSON");
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("spaces requests to the same host, not to different hosts", async () => {
    const { client, sleeps } = setup([json(1), json(2), json(3)], { minIntervalPerHostMs: 1_000 });
    await Promise.all([
      client.getJson("https://a.example.com/1", { ...opts, cacheKey: "1" }),
      client.getJson("https://a.example.com/2", { ...opts, cacheKey: "2" }),
      client.getJson("https://b.example.com/3", { ...opts, cacheKey: "3" }),
    ]);
    expect(sleeps).toEqual([1_000]);
  });
});

describe("parseRetryAfter", () => {
  it("reads seconds or an HTTP date", () => {
    expect(parseRetryAfter("5", 0)).toBe(5_000);
    expect(parseRetryAfter(new Date(10_000).toUTCString(), 4_000)).toBe(6_000);
    expect(parseRetryAfter("soon", 0)).toBeNull();
    expect(parseRetryAfter(null, 0)).toBeNull();
  });
});

describe("createFileCache", () => {
  it("round-trips an entry and ignores missing or broken files", async () => {
    const dir = await mkdtemp(join(tmpdir(), "job-copilot-cache-"));
    try {
      const cache = createFileCache(dir);
      await expect(cache.get("greenhouse/gitlab")).resolves.toBeNull();
      await cache.set("greenhouse/gitlab", { url: "https://x", fetchedAt: 42, body: { jobs: [] } });
      await expect(cache.get("greenhouse/gitlab")).resolves.toEqual({ url: "https://x", fetchedAt: 42, body: { jobs: [] } });
      // Unsafe characters in a key cannot escape the cache directory.
      await cache.set("../evil key", { url: "u", fetchedAt: 1, body: null });
      await expect(cache.get("../evil key")).resolves.toMatchObject({ fetchedAt: 1 });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
