import { describe, expect, it } from "vitest";
import { canonicalizeUrl, contentHash, normalizeForHash } from "./dedupe";

describe("canonicalizeUrl", () => {
  it("drops tracking parameters, the fragment, www and the trailing slash, and sorts the rest", () => {
    expect(canonicalizeUrl("http://www.Example.com/jobs/123/?utm_source=x&b=2&a=1&ref=hn#apply")).toBe(
      "https://example.com/jobs/123?a=1&b=2",
    );
  });

  it("keeps parameters that identify the job", () => {
    expect(canonicalizeUrl("https://example.com/careers?gh_jid=123&utm_medium=email")).toBe(
      "https://example.com/careers?gh_jid=123",
    );
  });

  it("treats the two Greenhouse board hosts and any letter case as one", () => {
    const a = canonicalizeUrl("https://job-boards.greenhouse.io/GitLab/jobs/8955474002?gh_src=abc");
    const b = canonicalizeUrl("https://boards.greenhouse.io/gitlab/jobs/8955474002");
    expect(a).toBe("https://boards.greenhouse.io/gitlab/jobs/8955474002");
    expect(a).toBe(b);
  });

  it("maps a Lever or Ashby application page to its posting", () => {
    expect(
      canonicalizeUrl("https://jobs.lever.co/metabase/5eca795c-48dd-496a-be23-2181068a5450/apply?lever-source=LinkedIn"),
    ).toBe("https://jobs.lever.co/metabase/5eca795c-48dd-496a-be23-2181068a5450");
    expect(canonicalizeUrl("https://jobs.ashbyhq.com/Railway/6ddcfe47-6cce-469b-ba6d-4f0e83440c9d/application")).toBe(
      "https://jobs.ashbyhq.com/railway/6ddcfe47-6cce-469b-ba6d-4f0e83440c9d",
    );
  });

  it("keeps path case on other hosts, unusual ports and the root path", () => {
    expect(canonicalizeUrl("https://example.com/Jobs/ABC")).toBe("https://example.com/Jobs/ABC");
    expect(canonicalizeUrl("https://example.com:8443/x")).toBe("https://example.com:8443/x");
    expect(canonicalizeUrl("https://example.com")).toBe("https://example.com/");
  });

  it("returns null for anything that is not a web URL", () => {
    expect(canonicalizeUrl("not a url")).toBeNull();
    expect(canonicalizeUrl("mailto:jobs@example.com")).toBeNull();
    expect(canonicalizeUrl("")).toBeNull();
    expect(canonicalizeUrl(null)).toBeNull();
  });
});

describe("contentHash", () => {
  const base = { title: "Senior Engineer", company: "Acme", location: "Remote", description: "Build things.\n\nWith   TypeScript!" };

  it("ignores case, punctuation and whitespace", () => {
    expect(normalizeForHash("  Hello,\n  WORLD! ")).toBe("hello world");
    expect(
      contentHash({ title: "senior  engineer", company: "ACME", location: "remote", description: "Build things. With TypeScript" }),
    ).toBe(contentHash(base));
  });

  it("changes when the location changes: one posting per region stays separate", () => {
    expect(contentHash({ ...base, location: "Remote, EMEA" })).not.toBe(contentHash(base));
  });

  it("changes when a word of the description changes", () => {
    expect(contentHash({ ...base, description: "Build things with Rust" })).not.toBe(contentHash(base));
  });

  it("treats a missing field like an empty one", () => {
    expect(contentHash({ ...base, location: null })).toBe(contentHash({ ...base, location: "" }));
  });
});
