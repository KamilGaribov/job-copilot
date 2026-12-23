import { describe, expect, it } from "vitest";
import { loadSourceFixture } from "../../tests/fixtures/sources/load";
import { leverUrl, parseLeverPostings } from "./lever";

const company = { name: "Sample Labs", ats: "lever", token: "samplelabs" } as const;

describe("parseLeverPostings", () => {
  const result = parseLeverPostings(loadSourceFixture("lever-postings"), company);

  it("joins the description, the list sections and the closing text", () => {
    expect(result.jobs[0]).toMatchObject({
      source: "lever",
      externalId: "11111111-2222-4333-8444-555555555555",
      url: "https://jobs.lever.co/samplelabs/11111111-2222-4333-8444-555555555555",
      title: "Senior TypeScript Engineer",
      company: "Sample Labs",
      location: "Remote - Europe",
      postedAt: new Date(1797595200000),
      description: [
        "Sample Labs builds tools for data teams.",
        "",
        "We are hiring a Senior TypeScript Engineer.",
        "",
        "What you bring",
        "- 5+ years of TypeScript",
        "- Experience with Postgres & Redis",
        "",
        "Nice to have",
        "- LLM integrations",
        "",
        "Compensation",
        "The base salary range for this role is $90K–$140K annually.",
      ].join("\n"),
    });
  });

  it("keeps workplace type, locations and the salary range as labelled fields", () => {
    expect(result.jobs[0]?.sourceFields).toEqual({
      "Workplace type": "remote",
      Commitment: "Full-time (remote)",
      Department: "Engineering / Platform",
      Country: "DE",
      "All locations": "Remote - Europe; Remote - Middle East",
      Salary: "90,000–140,000 USD (per-year-salary)",
    });
  });

  it("converts the HTML description when there is no plain-text one", () => {
    expect(result.jobs[1]).toMatchObject({
      title: "Product Engineer",
      location: null,
      description: 'Help us build the "next" dashboard.',
      sourceFields: { "Workplace type": "hybrid", Commitment: "Contract", Department: "Product" },
    });
  });

  it("reports a posting without a title", () => {
    expect(result.jobs).toHaveLength(2);
    expect(result.invalid).toEqual([
      { externalId: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee", message: expect.stringContaining("text") },
    ]);
  });

  it("rejects an error object instead of a postings list", () => {
    expect(() => parseLeverPostings({ ok: false, error: "Document not found" }, company)).toThrow(/Lever postings/);
  });

  it("builds the postings URL", () => {
    expect(leverUrl("metabase")).toBe("https://api.lever.co/v0/postings/metabase?mode=json");
  });
});
