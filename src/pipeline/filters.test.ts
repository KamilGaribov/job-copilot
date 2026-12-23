import { describe, expect, it } from "vitest";
import { job } from "../../tests/fixtures/jobs/postings";
import {
  checkCandidateTimeZones,
  checkHours,
  checkPay,
  checkRegion,
  checkRemote,
  checkSeniority,
  evaluateHardFilters,
} from "./filters";

const WINTER = new Date("2027-01-15T12:00:00Z");
const SUMMER = new Date("2027-07-15T12:00:00Z");

const hours = (workingHours: Partial<ReturnType<typeof job>["workingHours"]>) =>
  job({ workingHours: { kind: "fixed", start: null, end: null, timeZone: null, overlapHours: null, ...workingHours } });

describe("evaluateHardFilters", () => {
  it("passes a job whose values are all unknown: unknown is not a reason to reject", () => {
    const result = evaluateHardFilters(
      { job: job({ seniority: "unknown", remote: "unknown", employmentType: "unknown" }), postedAt: null },
      WINTER,
    );
    expect(result).toEqual({ passed: true, reasons: [], warnings: [], hoursFit: "not_stated", usdPerHour: null });
  });

  it("collects every reason, not just the first", () => {
    const result = evaluateHardFilters(
      {
        job: job({ seniority: "junior", remote: "onsite", allowedRegions: ["usa"], locationRestrictions: "US only" }),
        postedAt: new Date("2026-11-20T00:00:00Z"),
      },
      WINTER,
    );
    expect(result.passed).toBe(false);
    expect(result.reasons).toEqual([
      "Posted 56 days ago (limit 30)",
      "On-site role",
      "Location limited to US only",
      "Junior role",
    ]);
  });
});

describe("remote, seniority", () => {
  it("rejects hybrid and on-site roles, juniors and internships", () => {
    expect(checkRemote(job({ remote: "hybrid" })).reason).toBe("Hybrid role (remote only)");
    expect(checkRemote(job({ remote: "unknown" }))).toEqual({});
    expect(checkSeniority(job({ seniority: "junior" })).reason).toBe("Junior role");
    expect(checkSeniority(job({ employmentType: "internship", seniority: "unknown" })).reason).toBe("Internship");
    expect(checkSeniority(job({ seniority: "mid" }))).toEqual({});
  });
});

describe("checkRegion", () => {
  it("passes regions that include Azerbaijan and no stated region", () => {
    expect(checkRegion(job())).toEqual({});
    expect(checkRegion(job({ allowedRegions: ["worldwide"] }))).toEqual({});
    expect(checkRegion(job({ allowedRegions: ["emea"] }))).toEqual({});
    expect(checkRegion(job({ allowedRegions: ["usa", "emea"] }))).toEqual({});
    expect(checkRegion(job({ allowedCountries: ["DE", "AZ"] }))).toEqual({});
  });

  it("rejects regions that exclude it and warns on ambiguous ones", () => {
    expect(checkRegion(job({ allowedRegions: ["eu_eea"], locationRestrictions: "EU only" })).reason).toBe(
      "Location limited to EU only",
    );
    expect(checkRegion(job({ allowedCountries: ["PL", "DE"] })).reason).toBe("Location limited to PL, DE");
    expect(checkRegion(job({ allowedRegions: ["europe"], locationRestrictions: "Europe" }))).toEqual({
      warning: 'Location "Europe" may not include Azerbaijan.',
    });
  });
});

describe("checkCandidateTimeZones", () => {
  it("compares the stated range with UTC+4, with one hour of tolerance", () => {
    const range = (minUtcOffset: number | null, maxUtcOffset: number | null) =>
      job({ candidateTimeZones: { minUtcOffset, maxUtcOffset } });
    expect(checkCandidateTimeZones(range(-11, 14), WINTER)).toEqual({});
    expect(checkCandidateTimeZones(range(null, null), WINTER)).toEqual({});
    expect(checkCandidateTimeZones(range(0, 3), WINTER).warning).toMatch(/just outside/);
    expect(checkCandidateTimeZones(range(-5, 1), WINTER).reason).toBe("Candidates must be in UTC−5 to UTC+1");
  });
});

describe("checkHours", () => {
  it("ranks flexible and unstated hours without rejecting", () => {
    expect(checkHours(job({ workingHours: { ...job().workingHours, kind: "flexible" } }), WINTER)).toEqual({ fit: "flexible" });
    expect(checkHours(job(), WINTER)).toEqual({ fit: "not_stated" });
  });

  it("accepts fixed hours that start between 08:00 and 13:00 Baku time", () => {
    expect(checkHours(hours({ start: "09:00", end: "17:00", timeZone: "CET" }), WINTER).fit).toBe("in_window");
    expect(checkHours(hours({ start: "09:00", end: "17:00", timeZone: "UK time" }), WINTER).fit).toBe("in_window");
    expect(checkHours(hours({ start: "9am", timeZone: "UTC+2" }), WINTER).fit).toBe("in_window");
  });

  it("rejects US business hours, and says when they are in Baku", () => {
    const est = checkHours(hours({ start: "09:00", end: "17:00", timeZone: "EST" }), WINTER);
    expect(est).toEqual({ fit: "out_of_window", reason: "Fixed hours 09:00–17:00 EST are 18:00–02:00 Baku time" });
    // Only a zone ("work EST hours"): 09:00–17:00 is assumed.
    expect(checkHours(hours({ timeZone: "ET" }), SUMMER).fit).toBe("out_of_window");
    // Too early is as bad as too late: 09:00 in Singapore is 05:00 in Baku.
    expect(checkHours(hours({ start: "09:00", timeZone: "SGT" }), WINTER).fit).toBe("out_of_window");
    expect(checkHours(hours({ start: "10:00", timeZone: "UK time" }), WINTER).fit).toBe("out_of_window");
  });

  it("checks that the required overlap fits inside 08:00–21:00 Baku time", () => {
    const overlap = (fields: Partial<ReturnType<typeof job>["workingHours"]>) => hours({ kind: "overlap", ...fields });
    expect(checkHours(overlap({ timeZone: "CET", overlapHours: 4 }), WINTER).fit).toBe("in_window");
    expect(checkHours(overlap({ start: "9am", end: "5pm", timeZone: "EST", overlapHours: 2 }), WINTER).fit).toBe("in_window");
    // No number stated: two hours are assumed, and EST leaves three (18:00–21:00).
    expect(checkHours(overlap({ timeZone: "EST" }), WINTER).fit).toBe("in_window");
    expect(checkHours(overlap({ start: "9am", end: "5pm", timeZone: "EST", overlapHours: 4 }), WINTER)).toEqual({
      fit: "out_of_window",
      reason: "Needs 4 h overlap with 09:00–17:00 EST (18:00–02:00 Baku time); only 3 h fall within 08:00–21:00",
    });
    expect(checkHours(overlap({ timeZone: "PT", overlapHours: 4 }), WINTER).fit).toBe("out_of_window");
  });

  it("passes hours it cannot place, with a warning", () => {
    expect(checkHours(hours({ start: "09:00", timeZone: "IST" }), WINTER)).toEqual({
      fit: "unclear",
      warning: 'Working hours in a time zone that could not be read ("IST").',
    });
    expect(checkHours(hours({ start: "09:00" }), WINTER).warning).toBe("Working hours stated without a time zone.");
  });
});

describe("checkPay", () => {
  const pay = (salaryMin: number | null, salaryMax: number | null, salaryCurrency: string | null, salaryPeriod: "hour" | "month" | "year" | null) =>
    job({ salaryMin, salaryMax, salaryCurrency, salaryPeriod });

  it("converts stated pay to USD per hour and rejects only when even the top is below $35", () => {
    expect(checkPay(pay(120_000, 150_000, "USD", "year"))).toEqual({ usdPerHour: { min: 57.69, max: 72.12 } });
    expect(checkPay(pay(30, 45, "EUR", "hour")).reason).toBeUndefined();
    expect(checkPay(pay(50_000, 60_000, "USD", "year")).reason).toBe("Pay up to $28.85/h is below the $35/h minimum");
    expect(checkPay(pay(4_000, null, "PLN", "month")).reason).toBe("Pay up to $6/h is below the $35/h minimum");
  });

  it("passes pay it cannot convert, with a warning", () => {
    expect(checkPay(pay(null, null, null, null))).toEqual({ usdPerHour: null });
    expect(checkPay(pay(5_000, null, "XYZ", "month")).warning).toMatch(/in XYZ/);
    expect(checkPay(pay(5_000, null, "USD", null)).warning).toMatch(/without a period/);
  });
});
