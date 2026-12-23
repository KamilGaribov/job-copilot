import { describe, expect, it } from "vitest";
import { buildManualRawJob, cleanPastedText, ManualJobInputSchema } from "./manual";

const TEXT = `Senior Full-Stack Engineer\r\n\r\n\r\n\r\nWe build tools for clinics.   \nRemote, flexible hours. ${"Details. ".repeat(30)}`;

describe("ManualJobInputSchema", () => {
  const input = { text: TEXT, url: "", title: "", company: "" };

  it("accepts a pasted posting with or without a link", () => {
    expect(ManualJobInputSchema.safeParse(input).success).toBe(true);
    expect(ManualJobInputSchema.safeParse({ ...input, url: "https://djinni.co/jobs/123-example/" }).success).toBe(true);
  });

  it("rejects text too short to be a posting and links that are not web links", () => {
    expect(ManualJobInputSchema.safeParse({ ...input, text: "Senior engineer, remote" }).error?.issues[0]?.message).toMatch(
      /at least 200 characters/,
    );
    expect(ManualJobInputSchema.safeParse({ ...input, url: "javascript:alert(1)" }).success).toBe(false);
    expect(ManualJobInputSchema.safeParse({ ...input, url: "not a url" }).success).toBe(false);
  });
});

describe("buildManualRawJob", () => {
  const pastedAt = new Date("2026-12-23T10:00:00Z");

  it("stores the cleaned text as a manual posting keyed by its content", () => {
    const raw = buildManualRawJob({ text: TEXT, url: "https://djinni.co/jobs/123-example/?utm_source=x", title: "", company: "Acme" }, pastedAt);
    expect(raw).toMatchObject({
      source: "manual",
      url: "https://djinni.co/jobs/123-example/?utm_source=x",
      canonicalUrl: "https://djinni.co/jobs/123-example",
      title: null,
      company: "Acme",
      postedAt: null,
      payload: { pastedAt: "2026-12-23T10:00:00.000Z", url: "https://djinni.co/jobs/123-example/?utm_source=x" },
    });
    expect(raw.externalId).toBe(`paste-${raw.contentHash.slice(0, 20)}`);
    expect(raw.description.startsWith("Senior Full-Stack Engineer\n\nWe build tools for clinics.\nRemote")).toBe(true);
  });

  it("gives the same text the same identity, so a second paste is recognized", () => {
    const a = buildManualRawJob({ text: TEXT, url: "", title: "", company: "" }, pastedAt);
    const b = buildManualRawJob({ text: `${TEXT}\n\n`, url: "", title: "", company: "" }, new Date());
    expect(b.externalId).toBe(a.externalId);
  });

  it("cleans pasted line breaks and trailing spaces", () => {
    expect(cleanPastedText("a  \r\nb\r\n\r\n\r\n\r\nc\u00a0\n")).toBe("a\nb\n\nc");
  });
});
