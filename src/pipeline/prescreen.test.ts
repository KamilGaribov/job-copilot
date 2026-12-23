import { describe, expect, it } from "vitest";
import { crossBoardSkips, locationLock, prescreen, titleRejection, type ScreenInput } from "./prescreen";

const NOW = new Date("2026-12-23T12:00:00Z");
const posting = (overrides: Partial<ScreenInput> = {}): ScreenInput => ({
  source: "greenhouse",
  title: "Senior Full-Stack Engineer",
  location: "Remote",
  sourceFields: {},
  postedAt: new Date("2026-12-20T00:00:00Z"),
  ...overrides,
});

describe("titleRejection", () => {
  it("keeps engineering titles in the target stack", () => {
    for (const title of [
      "Senior Full-Stack Engineer",
      "Founding Engineer (Full-stack)",
      "Product Engineer",
      "Frontend Lead",
      "Senior Full-Stack Engineer (Java/React)",
      "Watershed | AI engineers (senior/staff) | London",
      "Tech Lead, Platform UI",
    ]) {
      expect(titleRejection(title), title).toBeNull();
    }
  });

  it("drops non-engineering, junior, other-specialty and other-stack titles", () => {
    expect(titleRejection("Account Executive, Mid Market")).toBe("not an engineering title");
    expect(titleRejection("Junior Frontend Developer")).toBe('excluded by "Junior"');
    expect(titleRejection("Engineering Manager, Payments")).toBe('excluded by "Manager"');
    expect(titleRejection("Software Engineer - AI Trainer")).toMatch(/excluded/);
    expect(titleRejection("Senior iOS Engineer")).toBe('excluded by "iOS"');
    expect(titleRejection("Senior Java Engineer")).toBe('other stack "Java"');
    expect(titleRejection("Senior .NET Developer")).toBe('other stack ".NET"');
    expect(titleRejection("C++ Systems Engineer")).toBe('other stack "C++"');
    expect(titleRejection("Business Developer")).toBe('excluded by "Business Developer"');
    expect(titleRejection("Fortran Developer")).toBe('other stack "Fortran"');
  });
});

describe("locationLock", () => {
  it("flags locations made only of places outside Azerbaijan's regions", () => {
    for (const location of ["Remote - US", "USA Only", "Canada, USA", "New York, NY; Seattle, WA", "Remote (United States | Canada)", "Lisbon, Portugal", "Germany, Remote"]) {
      expect(locationLock(location), location).toBe(location);
    }
  });

  it("lets through anything that may include Azerbaijan or is unclear", () => {
    for (const location of [null, "", "Remote", "Remote, EMEA", "Anywhere in the World", "Europe, USA", "Berlin or Baku", "Phoenix, AZ", "Tbilisi, Georgia", "148 countries, including Azerbaijan"]) {
      expect(locationLock(location), String(location)).toBeNull();
    }
  });
});

describe("prescreen", () => {
  it("passes a fresh remote engineering posting", () => {
    expect(prescreen(posting(), NOW)).toEqual({ pass: true });
    expect(prescreen(posting({ postedAt: null }), NOW)).toEqual({ pass: true });
  });

  it("rejects old postings, office roles and locked locations, with the reason", () => {
    expect(prescreen(posting({ postedAt: new Date("2026-11-01T00:00:00Z") }), NOW)).toEqual({
      pass: false,
      reason: "stale",
      detail: "posted 52 days ago",
    });
    expect(prescreen(posting({ sourceFields: { "Location Type": "On-Site" } }), NOW)).toMatchObject({ reason: "not_remote" });
    expect(prescreen(posting({ sourceFields: { "Workplace type": "Hybrid" } }), NOW)).toMatchObject({ reason: "not_remote" });
    expect(prescreen(posting({ sourceFields: { Remote: "no" } }), NOW)).toMatchObject({ reason: "not_remote" });
    expect(prescreen(posting({ location: "Remote - US" }), NOW)).toMatchObject({ reason: "location" });
    expect(prescreen(posting({ title: "Sales Director" }), NOW)).toMatchObject({ reason: "title" });
  });
});

describe("crossBoardSkips", () => {
  const item = (id: number, source: ScreenInput["source"], company: string | null = "Acme", title = "Senior Engineer") => ({
    id,
    source,
    company,
    title,
  });

  it("keeps the company's own board and every regional copy on it", () => {
    const skips = crossBoardSkips([
      item(1, "weworkremotely"),
      item(2, "greenhouse"),
      item(3, "jobicy", "ACME", "Senior engineer"),
      item(4, "greenhouse"),
    ]);
    expect([...skips]).toEqual([
      [1, 2],
      [3, 2],
    ]);
  });

  it("keeps one aggregator copy in source priority order, and never skips pasted jobs", () => {
    const skips = crossBoardSkips([item(5, "weworkremotely"), item(6, "himalayas"), item(7, "manual"), item(8, "djinni", null)]);
    expect([...skips]).toEqual([[5, 6]]);
  });
});
