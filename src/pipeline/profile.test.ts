import { describe, expect, it } from "vitest";
import {
  parseSkillList,
  profileItemEmbeddingInput,
  summaryFromProfile,
  toProfileItemRows,
  uniqueStrings,
} from "./profile";

describe("toProfileItemRows", () => {
  it("trims, drops empty and duplicate items, and numbers positions", () => {
    const rows = toProfileItemRows([
      { text: "  Built a RAG assistant.  ", context: " Senior Engineer at Acme ", skills: ["RAG", "rag", " "] },
      { text: "", context: null, skills: [] },
      { text: "built a  RAG assistant.", context: null, skills: [] },
      { text: "Mentored 3 developers.", context: "  ", skills: [] },
    ]);
    expect(rows).toEqual([
      { text: "Built a RAG assistant.", context: "Senior Engineer at Acme", skills: ["RAG"], position: 0 },
      { text: "Mentored 3 developers.", context: null, skills: [], position: 1 },
    ]);
  });
});

describe("summaryFromProfile", () => {
  it("keeps the extracted values but drops repeated titles and skills", () => {
    const summary = summaryFromProfile({
      yearsExperience: 6,
      titles: ["Backend Engineer", "Senior Full-Stack Engineer", "backend engineer"],
      coreSkills: ["TypeScript", " React ", "typescript"],
      aiSkills: ["RAG", "pgvector", "RAG"],
      achievements: [{ text: "Built a RAG assistant.", context: null, skills: ["RAG"] }],
    });
    expect(summary).toEqual({
      yearsExperience: 6,
      titles: ["Backend Engineer", "Senior Full-Stack Engineer"],
      coreSkills: ["TypeScript", "React"],
      aiSkills: ["RAG", "pgvector"],
    });
  });
});

describe("profileItemEmbeddingInput", () => {
  it("appends skills so the vector also reflects named technologies", () => {
    expect(profileItemEmbeddingInput({ text: "Cut latency by 70%.", skills: ["Redis", "PostgreSQL"] })).toBe(
      "Cut latency by 70%.\nSkills: Redis, PostgreSQL",
    );
    expect(profileItemEmbeddingInput({ text: "Mentored 3 developers.", skills: [] })).toBe("Mentored 3 developers.");
  });
});

describe("skill list helpers", () => {
  it("parses comma and newline separated input", () => {
    expect(parseSkillList("TypeScript, React\nNext.js,, typescript ")).toEqual(["TypeScript", "React", "Next.js"]);
  });

  it("does not split on commas inside parentheses", () => {
    const skills = ["SSO (SAML, OIDC)", "AWS (S3, SQS, Lambda)", "Docker"];
    expect(parseSkillList(skills.join(", "))).toEqual(skills);
  });

  it("recovers from an unclosed parenthesis at the end of a line", () => {
    expect(parseSkillList("AWS (S3, SQS\nDocker, Redis")).toEqual(["AWS (S3, SQS", "Docker", "Redis"]);
  });

  it("keeps first-seen spelling when removing duplicates", () => {
    expect(uniqueStrings(["Node.js", "node.js", "NODE.JS"])).toEqual(["Node.js"]);
  });
});
