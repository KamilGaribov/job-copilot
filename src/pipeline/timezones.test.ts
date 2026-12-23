import { describe, expect, it } from "vitest";
import { convertClock, dailyOverlapMinutes, formatClock, parseClock, resolveTimeZone, utcOffsetMinutes } from "./timezones";

const WINTER = new Date("2027-01-15T12:00:00Z");
const SUMMER = new Date("2027-07-15T12:00:00Z");
const at = (clock: string) => parseClock(clock) ?? Number.NaN;

describe("parseClock", () => {
  it("reads the ways postings write times", () => {
    expect(parseClock("09:00")).toBe(540);
    expect(parseClock("9")).toBe(540);
    expect(parseClock("9am")).toBe(540);
    expect(parseClock("5 pm")).toBe(17 * 60);
    expect(parseClock("12am")).toBe(0);
    expect(parseClock("12pm")).toBe(720);
    expect(parseClock("17h30")).toBe(17 * 60 + 30);
    expect(parseClock("noon")).toBe(720);
    expect(parseClock("25:00")).toBeNull();
    expect(parseClock("morning")).toBeNull();
    expect(parseClock(null)).toBeNull();
  });
});

describe("resolveTimeZone", () => {
  it("maps abbreviations, names and offsets, and refuses ambiguous ones", () => {
    expect(resolveTimeZone("EST")).toBe("America/New_York");
    expect(resolveTimeZone("US Eastern Time")).toBe("America/New_York");
    expect(resolveTimeZone("Pacific Time (PT)")).toBe("America/Los_Angeles");
    expect(resolveTimeZone("CET")).toBe("Europe/Berlin");
    expect(resolveTimeZone("UK time")).toBe("Europe/London");
    expect(resolveTimeZone("Europe/Warsaw")).toBe("Europe/Warsaw");
    expect(resolveTimeZone("UTC+2")).toBe("UTC+02:00");
    expect(resolveTimeZone("GMT-5")).toBe("UTC-05:00");
    expect(resolveTimeZone("UTC+05:30")).toBe("UTC+05:30");
    expect(resolveTimeZone("GMT")).toBe("UTC+00:00");
    expect(resolveTimeZone("U.S. Central time")).toBe("America/Chicago");
    expect(resolveTimeZone("US business hours")).toBe("America/New_York");
    expect(resolveTimeZone("CET / CEST")).toBe("Europe/Berlin");
    expect(resolveTimeZone("Kyiv time")).toBe("Europe/Kyiv");
    expect(resolveTimeZone("European working hours")).toBe("Europe/Berlin");
    expect(resolveTimeZone("IST")).toBeNull();
    expect(resolveTimeZone("Mars/Olympus")).toBeNull();
  });
});

describe("conversion to Baku time", () => {
  it("follows daylight saving in the posting's zone (Baku has none)", () => {
    expect(utcOffsetMinutes("Asia/Baku", WINTER)).toBe(240);
    expect(utcOffsetMinutes("Asia/Baku", SUMMER)).toBe(240);
    expect(formatClock(convertClock(at("09:00"), "America/New_York", "Asia/Baku", WINTER))).toBe("18:00");
    expect(formatClock(convertClock(at("09:00"), "America/New_York", "Asia/Baku", SUMMER))).toBe("17:00");
    expect(formatClock(convertClock(at("09:00"), "Europe/Berlin", "Asia/Baku", WINTER))).toBe("12:00");
    expect(formatClock(convertClock(at("09:00"), "Europe/Berlin", "Asia/Baku", SUMMER))).toBe("11:00");
    expect(formatClock(convertClock(at("17:00"), "America/Los_Angeles", "Asia/Baku", WINTER))).toBe("05:00");
    expect(formatClock(convertClock(at("09:00"), "UTC+02:00", "Asia/Baku", WINTER))).toBe("11:00");
  });
});

describe("dailyOverlapMinutes", () => {
  const workday = { from: at("08:00"), to: at("21:00") };
  it("measures shared time, also for windows that cross midnight", () => {
    expect(dailyOverlapMinutes({ from: at("12:00"), to: at("20:00") }, workday)).toBe(8 * 60);
    expect(dailyOverlapMinutes({ from: at("18:00"), to: at("02:00") }, workday)).toBe(3 * 60);
    expect(dailyOverlapMinutes({ from: at("21:00"), to: at("05:00") }, workday)).toBe(0);
    expect(dailyOverlapMinutes({ from: at("05:00"), to: at("09:00") }, workday)).toBe(60);
  });
});
