import { describe, expect, it } from "vitest";
import { CLICHES, COVER_LETTER_MENTION_PATTERN } from "./applications";

describe("COVER_LETTER_MENTION_PATTERN", () => {
  // The list query runs the same pattern in Postgres (~*); this checks the JavaScript side.
  const mentions = (text: string) => new RegExp(COVER_LETTER_MENTION_PATTERN, "i").test(text);

  it("finds the usual ways a posting asks for a letter", () => {
    expect(mentions("Please attach your CV and a Cover Letter.")).toBe(true);
    expect(mentions("A covering letter is required")).toBe(true);
    expect(mentions("Send a short motivation letter")).toBe(true);
    expect(mentions("Motivational letter (optional)")).toBe(true);
    expect(mentions("Include a letter of motivation")).toBe(true);
    expect(mentions("Tell us why you want to join Northwind")).toBe(true);
    expect(mentions("Why do you want to work with us?")).toBe(true);
  });

  it("ignores postings that do not mention one", () => {
    expect(mentions("We value clear written communication.")).toBe(false);
    expect(mentions("Covers lettering and typography for the brand team.")).toBe(false);
  });

  it("uses no syntax that Postgres regex would read differently", () => {
    expect(COVER_LETTER_MENTION_PATTERN).not.toMatch(/\\b|\(\?/);
  });
});

describe("CLICHES", () => {
  it("is lowercase, so the check can compare against lowercased text", () => {
    for (const cliche of CLICHES) expect(cliche).toBe(cliche.toLowerCase());
  });
});
