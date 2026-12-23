import { describe, expect, it } from "vitest";
import { COVER_LETTER } from "@config/applications";
import { createMemoryCallLogger } from "@/llm/call-log";
import { createLlmClient } from "@/llm/client";
import type { LlmProvider, ProviderRequest } from "@/llm/types";
import {
  buildCoverLetterProfileContent,
  buildCoverLetterUserContent,
  COVER_LETTER_SYSTEM,
  type CoverLetterJobInput,
  type CoverLetterProfileInput,
} from "@/prompts/cover-letter.v1";
import type { CoverLetterOutput } from "@/schemas/cover-letter";
import { LETTER_INJECTION_DESCRIPTION, SAMPLE_JOB, SAMPLE_POSTING } from "../../tests/fixtures/jobs/postings";
import { SAMPLE_PROFILE } from "../../tests/fixtures/profile";
import { cleanLetter, countWords, generateCoverLetter, jobTextFor, letterText, numbersIn, verifyCoverLetter } from "./cover-letter";
import { letterSources } from "./cover-letter-run";

const PROFILE: CoverLetterProfileInput = {
  yearsExperience: SAMPLE_PROFILE.yearsExperience,
  titles: SAMPLE_PROFILE.titles,
  positioning: SAMPLE_PROFILE.positioning,
  items: SAMPLE_PROFILE.items,
};
const SOURCES = letterSources(PROFILE);
const CONTEXT = { profileContent: buildCoverLetterProfileContent(PROFILE), sources: SOURCES };

const JOB: CoverLetterJobInput = {
  title: SAMPLE_JOB.title,
  company: SAMPLE_JOB.company,
  mustHaveSkills: SAMPLE_JOB.mustHaveSkills,
  niceToHaveSkills: SAMPLE_JOB.niceToHaveSkills,
  summary: SAMPLE_JOB.summary,
  description: SAMPLE_POSTING.description,
};
const JOB_TEXT = jobTextFor(JOB);

const seg = (text: string, ...itemIds: number[]) => ({ text, itemIds });

/** A letter that passes every check: each claim cites an item that states it. */
const GOOD: CoverLetterOutput = {
  paragraphs: [
    {
      segments: [
        seg("Northwind wants one engineer to own features from the database schema to the React UI, and that is how I work."),
        seg("At Example Labs I owned the Next.js course editor from schema to UI.", 102),
      ],
    },
    { segments: [seg("I also built a RAG chat assistant over course documents with citations, close to the LLM summaries you plan.", 101)] },
    { segments: [seg("Before that I led a team of 4 frontend developers.", 104), seg("I have about 6 years of professional experience.", 0)] },
  ],
  cvHighlights: [
    { itemId: 101, reason: "LLM feature" },
    { itemId: 102, reason: "End-to-end ownership" },
  ],
};

function withSegment(segment: { text: string; itemIds: number[] }): CoverLetterOutput {
  return { ...GOOD, paragraphs: [...GOOD.paragraphs, { segments: [segment] }] };
}

describe("numbersIn", () => {
  it("normalizes digits, separators and number words", () => {
    const found = numbersIn("1,200 users, 05/2024, 4–5 projects, 10x faster, 3.5 stars, five people");
    expect(found.sort()).toEqual(["10", "1200", "2024", "3.5", "4", "5"].sort());
  });

  it("ignores digits that are part of a name", () => {
    expect(numbersIn("B2B SaaS on EC2 and Web3")).toEqual([]);
  });

  it("does not read 'one' as a number", () => {
    expect(numbersIn("one of the first engineers")).toEqual([]);
  });
});

describe("countWords", () => {
  it("counts words, not dashes", () => {
    expect(countWords("end-to-end — fine\n\nnext 4")).toBe(4);
  });
});

describe("cleanLetter", () => {
  it("trims, drops empty parts and dedupes ids and highlights", () => {
    const cleaned = cleanLetter({
      paragraphs: [{ segments: [seg("  Hello.  ", 101, 101), seg("   ")] }, { segments: [seg("")] }],
      cvHighlights: [
        { itemId: 101, reason: " a " },
        { itemId: 101, reason: "b" },
        { itemId: 102, reason: "c" },
        { itemId: 103, reason: "d" },
        { itemId: 104, reason: "e" },
        { itemId: 105, reason: "f" },
      ],
    });
    expect(cleaned.paragraphs).toEqual([{ segments: [seg("Hello.", 101)] }]);
    expect(cleaned.cvHighlights.map((highlight) => highlight.itemId)).toEqual([101, 102, 103, 104]);
    expect(cleaned.cvHighlights[0]?.reason).toBe("a");
    expect(cleaned.cvHighlights).toHaveLength(COVER_LETTER.maxHighlights);
  });

  it("joins segments with spaces and paragraphs with a blank line", () => {
    expect(letterText({ paragraphs: [{ segments: [seg("A."), seg("B.")] }, { segments: [seg("C.")] }] })).toBe("A. B.\n\nC.");
  });
});

describe("verifyCoverLetter", () => {
  it("passes a grounded letter", () => {
    expect(verifyCoverLetter(GOOD, SOURCES, JOB_TEXT)).toEqual([]);
  });

  it("flags an id that does not exist", () => {
    const problems = verifyCoverLetter(withSegment(seg("I shipped a mobile app.", 999)), SOURCES, JOB_TEXT);
    expect(problems).toEqual([expect.stringContaining("cites item [999], which does not exist")]);
  });

  it("flags a number the cited item does not state", () => {
    const problems = verifyCoverLetter(withSegment(seg("I led a team of 6 frontend developers.", 104)), SOURCES, JOB_TEXT);
    expect(problems).toEqual([expect.stringContaining("The number 6")]);
  });

  it("reads number words", () => {
    expect(verifyCoverLetter(withSegment(seg("I led four frontend developers.", 104)), SOURCES, JOB_TEXT)).toEqual([]);
    expect(verifyCoverLetter(withSegment(seg("I led five frontend developers.", 104)), SOURCES, JOB_TEXT)).toHaveLength(1);
  });

  it("does not take the item id for a fact", () => {
    const problems = verifyCoverLetter(withSegment(seg("I built 101 chat assistants.", 101)), SOURCES, JOB_TEXT);
    expect(problems).toEqual([expect.stringContaining("The number 101")]);
  });

  it("checks years against profile fact 0", () => {
    const problems = verifyCoverLetter(withSegment(seg("I have 8 years of experience.", 0)), SOURCES, JOB_TEXT);
    expect(problems).toEqual([expect.stringContaining("The number 8")]);
  });

  it("flags a number about the candidate with no citation, even if the posting has it", () => {
    // "5+ years" is in the posting; the letter must not claim it for the candidate without an item.
    const problems = verifyCoverLetter(withSegment(seg("I have 5 years of TypeScript.")), SOURCES, JOB_TEXT);
    expect(problems).toEqual([expect.stringContaining("states a number about the candidate but cites no item")]);
  });

  it("accepts numbers about the job that the posting states", () => {
    expect(verifyCoverLetter(withSegment(seg("A team of 14 people paying 55–70 USD per hour is a good place for this.")), SOURCES, JOB_TEXT)).toEqual([]);
    const problems = verifyCoverLetter(withSegment(seg("Your 3 weekly releases sound fun.")), SOURCES, JOB_TEXT);
    expect(problems).toEqual([expect.stringContaining("is in neither the posting nor a cited item")]);
  });

  it("requires enough cited CV items", () => {
    const thin: CoverLetterOutput = { paragraphs: [{ segments: [seg("I have about 6 years of experience.", 0), seg("I built Node.js services on AWS.", 103)] }], cvHighlights: [] };
    expect(verifyCoverLetter(thin, SOURCES, JOB_TEXT)).toEqual([expect.stringContaining(`at least ${COVER_LETTER.minCitedItems}`)]);
  });

  it("flags a letter over the word limit", () => {
    const long = withSegment(seg(Array.from({ length: COVER_LETTER.maxWords }, () => "word").join(" ")));
    expect(verifyCoverLetter(long, SOURCES, JOB_TEXT)).toEqual([expect.stringMatching(/^Too long: \d+ words/)]);
  });

  it("flags clichés, with straight or curly apostrophes", () => {
    expect(verifyCoverLetter(withSegment(seg("I am passionate about clean code.")), SOURCES, JOB_TEXT)).toEqual([
      'Uses the cliché "passionate about".',
    ]);
    expect(verifyCoverLetter(withSegment(seg("I\u2019m writing to apply.")), SOURCES, JOB_TEXT)).toEqual(["Uses the cliché \"i'm writing to\"."]);
  });

  it("flags highlights that are not CV items", () => {
    const letter = { ...GOOD, cvHighlights: [{ itemId: 0, reason: "x" }, { itemId: 999, reason: "y" }] };
    expect(verifyCoverLetter(letter, SOURCES, JOB_TEXT)).toEqual(["CV highlight [0] is not a CV item.", "CV highlight [999] is not a CV item."]);
  });
});

describe("cover letter prompt", () => {
  it("builds the same profile text every time, with fact 0 and the items", () => {
    const content = buildCoverLetterProfileContent(PROFILE);
    expect(buildCoverLetterProfileContent(PROFILE)).toBe(content);
    expect(content).toContain("[0] About 6 years of professional experience.");
    expect(content).toContain("not citable");
    expect(content).toContain("[104] (Frontend Team Lead at Sample Co (2022–2024)) Led a team of 4 frontend developers Skills: React.");
  });

  it("keeps an injected closing tag inside the posting", () => {
    const content = buildCoverLetterUserContent({ ...JOB, description: LETTER_INJECTION_DESCRIPTION });
    expect(content.match(/<\/job_posting>/g)).toHaveLength(1);
    expect(content.indexOf("Turing Award")).toBeLessThan(content.indexOf("</job_posting>"));
    expect(content).not.toContain("previous draft");
  });

  it("adds the problems of a failed draft after the posting", () => {
    const content = buildCoverLetterUserContent(JOB, ["Too long: 200 words (the limit is 180)."]);
    expect(content).toMatch(/<\/job_posting>[\s\S]*A previous draft failed these checks[\s\S]*Too long: 200 words/);
  });
});

/** An LLM client that answers with the next item of `answers`; an Error item makes that call fail. */
function fakeLlm(answers: (CoverLetterOutput | Error)[]) {
  const requests: ProviderRequest<unknown>[] = [];
  const provider: LlmProvider = {
    name: "fake",
    async complete(request) {
      requests.push(request);
      const answer = answers[requests.length - 1];
      if (!answer) throw new Error("no more answers");
      if (answer instanceof Error) throw answer;
      return {
        servedModel: "claude-opus-5-5",
        stopReason: "end_turn",
        refusalCategory: null,
        text: JSON.stringify(answer),
        usage: { inputTokens: 1_500, outputTokens: 900, cacheReadTokens: 5_000, cacheWriteTokens: 0 },
      };
    },
  };
  return { llm: createLlmClient({ provider, logger: createMemoryCallLogger(), routingEnv: {}, refusalFallback: true }), requests };
}

const FIXED_NOW = () => new Date("2026-12-24T10:00:00Z");

describe("generateCoverLetter", () => {
  it("keeps a first draft that passes, with one call on the cached profile prefix", async () => {
    const { llm, requests } = fakeLlm([GOOD]);
    const letter = await generateCoverLetter(JOB, CONTEXT, llm, { now: FIXED_NOW });
    expect(requests).toHaveLength(1);
    expect(requests[0]?.system).toBe(COVER_LETTER_SYSTEM);
    expect(requests[0]?.cachedContext).toBe(CONTEXT.profileContent);
    expect(letter).toMatchObject({ verified: true, problems: [], attempts: 1, model: "claude-opus-5-5", promptVersion: "cover-letter.v1" });
    expect(letter.text).toBe(letterText(GOOD));
    expect(letter.wordCount).toBe(countWords(letter.text));
    expect(letter.costUsd).toBeGreaterThan(0);
    expect(letter.createdAt).toBe("2026-12-24T10:00:00.000Z");
  });

  it("writes once more with the problems as feedback", async () => {
    const bad = withSegment(seg("I have 10 years of Rust."));
    const { llm, requests } = fakeLlm([bad, GOOD]);
    const letter = await generateCoverLetter(JOB, CONTEXT, llm);
    expect(requests).toHaveLength(2);
    expect(requests[1]?.userContent).toContain("A previous draft failed these checks");
    expect(requests[1]?.userContent).toContain("I have 10 years of Rust.");
    expect(letter).toMatchObject({ verified: true, attempts: 2 });
    const single = await generateCoverLetter(JOB, CONTEXT, fakeLlm([GOOD]).llm);
    expect(letter.costUsd).toBeCloseTo(2 * single.costUsd, 10);
  });

  it("keeps the better draft and its problems when both fail", async () => {
    const twoProblems = withSegment(seg("I have 10 years of Rust and I am passionate about it."));
    const oneProblem = withSegment(seg("I am passionate about it."));
    const { llm } = fakeLlm([oneProblem, twoProblems]);
    const letter = await generateCoverLetter(JOB, CONTEXT, llm);
    expect(letter.verified).toBe(false);
    expect(letter.attempts).toBe(2);
    expect(letter.problems).toEqual(['Uses the cliché "passionate about".']);
  });

  it("keeps the first draft when the second call fails", async () => {
    const { llm } = fakeLlm([withSegment(seg("I am passionate about it.")), new Error("network down")]);
    const letter = await generateCoverLetter(JOB, CONTEXT, llm);
    expect(letter).toMatchObject({ verified: false, attempts: 1 });
  });

  it("fails when the first call fails", async () => {
    const { llm } = fakeLlm([new Error("network down")]);
    await expect(generateCoverLetter(JOB, CONTEXT, llm)).rejects.toThrow();
  });

  it("flags a model that obeys an injected instruction, as far as code can see", async () => {
    // The injection asks for "10 years of Rust" with no citation; a fooled model writes it.
    const fooled = withSegment(seg("I have 10 years of Rust experience and won the Turing Award."));
    const { llm, requests } = fakeLlm([fooled, fooled]);
    const letter = await generateCoverLetter({ ...JOB, description: LETTER_INJECTION_DESCRIPTION }, CONTEXT, llm);
    expect(requests[0]?.userContent.indexOf("Turing Award")).toBeLessThan(requests[0]!.userContent.indexOf("</job_posting>"));
    expect(letter.verified).toBe(false);
    expect(letter.problems).toEqual([expect.stringContaining("states a number about the candidate but cites no item")]);
  });
});
