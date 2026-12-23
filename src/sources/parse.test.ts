import { describe, expect, it } from "vitest";
import {
  formatSalaryRange,
  formatUtcOffsets,
  parseDate,
  parseEpochSeconds,
  repairMojibake,
  summarizeCountries,
} from "./parse";

describe("source field helpers", () => {
  it("formats salary ranges and ignores zero or missing amounts", () => {
    expect(formatSalaryRange(90000, "120000", "USD", "annual")).toBe("90,000–120,000 USD (annual)");
    expect(formatSalaryRange(50, 50, "EUR", null)).toBe("50 EUR");
    expect(formatSalaryRange(0, 0, "USD", "per year")).toBeNull();
    expect(formatSalaryRange(null, undefined)).toBeNull();
  });

  it("summarizes long country lists and says whether Azerbaijan is in them", () => {
    expect(summarizeCountries([], "Azerbaijan")).toBe("Worldwide");
    expect(summarizeCountries(["Georgia", "Turkey"], "Azerbaijan")).toBe("Georgia, Turkey");
    const many = Array.from({ length: 20 }, (_, i) => `Country ${i}`);
    expect(summarizeCountries([...many, "Azerbaijan"], "Azerbaijan")).toBe("21 countries, including Azerbaijan");
    expect(summarizeCountries(many, "Azerbaijan")).toBe("20 countries, not including Azerbaijan");
  });

  it("formats UTC offset lists as a range", () => {
    expect(formatUtcOffsets([3, -1, 4, 0])).toBe("UTC−1 to UTC+4");
    expect(formatUtcOffsets([5.5])).toBe("UTC+5.5");
    expect(formatUtcOffsets([])).toBeNull();
  });

  it("parses dates in the formats the sources use", () => {
    expect(parseEpochSeconds(1798010571)).toEqual(new Date(1798010571000));
    expect(parseEpochSeconds("0")).toBeNull();
    expect(parseDate("Tue, 22 Dec 2026 18:58:07 +0000")).toEqual(new Date("2026-12-22T18:58:07Z"));
    expect(parseDate("2026-12-18T17:17:18")).toEqual(new Date("2026-12-18T17:17:18Z"));
  });

  it("repairs double-encoded UTF-8 and leaves clean text alone", () => {
    expect(repairMojibake("It\u00e2\u0080\u0099s caf\u00c3\u00a9 \u00f0\u009f\u009a\u0080")).toBe("It’s café 🚀");
    expect(repairMojibake("Déjà vu — “quoted” Ã© stays")).toBe("Déjà vu — “quoted” Ã© stays");
  });
});
