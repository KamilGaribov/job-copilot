import { describe, expect, it } from "vitest";
import { parseSkillList, profileItemEmbeddingInput, toProfileItemRows, uniqueStrings } from "./profile";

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

  it("keeps first-seen spelling when removing duplicates", () => {
    expect(uniqueStrings(["Node.js", "node.js", "NODE.JS"])).toEqual(["Node.js"]);
  });
});
