import { describe, expect, it } from "vitest";
import { loadSourceFixture } from "../../tests/fixtures/sources/load";
import { formatMetadataValue, greenhouseUrl, parseGreenhouseBoard } from "./greenhouse";

const company = { name: "Example Corp (config)", ats: "greenhouse", token: "examplecorp" } as const;

describe("parseGreenhouseBoard", () => {
  const result = parseGreenhouseBoard(loadSourceFixture("greenhouse-board"), company);

  it("maps a posting and decodes the double-encoded HTML into text", () => {
    expect(result.jobs[0]).toMatchObject({
      source: "greenhouse",
      externalId: "4000001",
      url: "https://job-boards.greenhouse.io/examplecorp/jobs/4000001?gh_src=newsletter",
      title: "Senior Full-Stack Engineer",
      company: "Example Corp",
      location: "Remote - EMEA",
      postedAt: new Date("2026-12-18T14:30:00.000Z"),
      description: [
        "About the role",
        "",
        "Build our TypeScript & React product. Work from anywhere in EMEA.",
        "",
        "- 5+ years with Node.js",
        "- Postgres",
        "",
        "Our benefits (https://example.com/benefits)",
      ].join("\n"),
      sourceFields: {
        Department: "Engineering",
        "Time Type": "Full time",
        "Pay Transparency Range": "120,000–150,000 USD",
        "Tech Stack": "TypeScript, Postgres",
      },
    });
  });

  it("falls back to the configured company name and updated_at, and drops scripts", () => {
    expect(result.jobs[1]).toMatchObject({
      externalId: "4000002",
      company: "Example Corp (config)",
      location: null,
      postedAt: new Date("2026-12-21T13:15:00.000Z"),
      // An escaped tag in the text stays text; a real <script> disappears.
      description: "What you will do\n\nShip <Suspense> boundaries.\nSecond line.",
      sourceFields: {},
    });
  });

  it("skips and reports an item without a title instead of failing the board", () => {
    expect(result.jobs).toHaveLength(2);
    expect(result.invalid).toEqual([{ externalId: "4000003", message: expect.stringContaining("title") }]);
  });

  it("keeps the untouched item as the payload", () => {
    expect(result.jobs[0]?.payload).toMatchObject({ id: 4000001, requisition_id: "ENG-101" });
  });

  it("rejects a response without a jobs list", () => {
    expect(() => parseGreenhouseBoard({ error: "not found" }, company)).toThrow(/Unexpected Greenhouse board response/);
  });

  it("builds the board URL with content", () => {
    expect(greenhouseUrl("gitlab")).toBe("https://boards-api.greenhouse.io/v1/boards/gitlab/jobs?content=true");
  });
});

describe("formatMetadataValue", () => {
  it("formats the custom field shapes seen on real boards", () => {
    expect(formatMetadataValue("Full time")).toBe("Full time");
    expect(formatMetadataValue(true)).toBe("true");
    expect(formatMetadataValue(["A", 1, "B"])).toBe("A, B");
    expect(formatMetadataValue({ unit: "EUR", min_value: "50000.0", max_value: null })).toBe("50,000 EUR");
    expect(formatMetadataValue({ something: "else" })).toBeNull();
    expect(formatMetadataValue(null)).toBeNull();
  });
});
