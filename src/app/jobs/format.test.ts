import { describe, expect, it } from "vitest";
import { formatCalendarDate, formatFollowUp } from "./format";

describe("formatFollowUp", () => {
  it("words the day count from the database", () => {
    expect(formatFollowUp(null)).toBeNull();
    expect(formatFollowUp(0)).toBe("Follow up today");
    expect(formatFollowUp(1)).toBe("Follow up in 1 day");
    expect(formatFollowUp(5)).toBe("Follow up in 5 days");
    expect(formatFollowUp(-1)).toBe("Follow-up overdue by 1 day");
    expect(formatFollowUp(-3)).toBe("Follow-up overdue by 3 days");
  });
});

describe("formatCalendarDate", () => {
  it("shows the stored date whatever the server time zone", () => {
    expect(formatCalendarDate("2026-12-31")).toBe("31 Dec");
    expect(formatCalendarDate("2027-01-01")).toBe("1 Jan");
  });
});
