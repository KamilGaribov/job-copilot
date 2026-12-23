import type { ScoreProfileInput } from "@/prompts/job-score.v1";

/** A fictional candidate for scoring tests. Not the user's CV: tests never hold real CV content. */
export const SAMPLE_PROFILE: ScoreProfileInput = {
  yearsExperience: 6,
  titles: ["Senior Full-Stack Engineer", "Frontend Team Lead"],
  coreSkills: ["TypeScript", "React", "Next.js", "Node.js", "PostgreSQL", "AWS"],
  aiSkills: ["RAG", "Embeddings", "OpenAI API"],
  positioning: {
    aboutMe: "Product-minded engineer who owns features end to end.",
    targetRoles: ["Senior Full-Stack Engineer", "Product Engineer"],
    goals: "Build AI product features.",
  },
  items: [
    { id: 101, text: "Built a RAG chat assistant over course documents with citations", context: "Senior Engineer at Example Labs (2024–2026)", skills: ["RAG", "OpenAI API", "PostgreSQL"] },
    { id: 102, text: "Owned the Next.js course editor from schema to UI", context: "Senior Engineer at Example Labs (2024–2026)", skills: ["Next.js", "React", "TypeScript"] },
    { id: 103, text: "Built Node.js services on AWS with SQS and Lambda", context: "Senior Engineer at Example Labs (2024–2026)", skills: ["Node.js", "AWS"] },
    { id: 104, text: "Led a team of 4 frontend developers", context: "Frontend Team Lead at Sample Co (2022–2024)", skills: ["React"] },
  ],
};
