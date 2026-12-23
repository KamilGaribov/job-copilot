import type { Db } from "@/db/client";
import { saveCoverLetter } from "@/db/queries/applications";
import { getProfileView, type ProfileView } from "@/db/queries/profile";
import { loadJobForScoring } from "@/db/queries/scoring";
import type { LlmClient } from "@/llm/client";
import {
  buildCoverLetterProfileContent,
  itemLine,
  PROFILE_FACT_ID,
  profileFactText,
  type CoverLetterProfileInput,
} from "@/prompts/cover-letter.v1";
import type { StoredCoverLetter } from "@/schemas/cover-letter";
import { generateCoverLetter, type LetterContext } from "./cover-letter";
import { NoProfileError } from "./score-run";

export function letterProfileFrom(view: ProfileView): CoverLetterProfileInput {
  return {
    yearsExperience: view.summary?.yearsExperience ?? null,
    titles: view.summary?.titles ?? [],
    positioning: view.positioning,
    items: view.items.map(({ id, text, context, skills }) => ({ id, text, context, skills })),
  };
}

/** Id → the text the model sees for it: profile fact 0 and every CV item. The checks and the UI read the same text. */
export function letterSources(profile: CoverLetterProfileInput): Map<number, string> {
  const sources = new Map<number, string>([[PROFILE_FACT_ID, `[${PROFILE_FACT_ID}] ${profileFactText(profile)}`]]);
  for (const item of profile.items) sources.set(item.id, itemLine(item));
  return sources;
}

/** The profile part of the letter prompt and the texts the checks compare against. */
export async function loadLetterContext(db: Db): Promise<LetterContext> {
  const view = await getProfileView(db);
  if (!view || view.items.length === 0) throw new NoProfileError();
  const profile = letterProfileFrom(view);
  return { profileContent: buildCoverLetterProfileContent(profile), sources: letterSources(profile) };
}

/** Write a letter for one job and save it on the job's application. */
export async function writeAndSaveLetter(
  jobId: number,
  deps: { db: Db; llm: LlmClient },
  context: LetterContext,
  options: { runTag?: string; modelOverride?: string } = {},
): Promise<StoredCoverLetter> {
  const job = await loadJobForScoring(deps.db, jobId);
  if (!job) throw new Error(`Job ${jobId} does not exist`);
  const n = job.normalized;
  const letter = await generateCoverLetter(
    {
      title: n.title,
      company: n.company,
      mustHaveSkills: n.mustHaveSkills,
      niceToHaveSkills: n.niceToHaveSkills,
      summary: n.summary,
      description: job.description,
    },
    context,
    deps.llm,
    { ...options, jobId },
  );
  await saveCoverLetter(deps.db, jobId, letter);
  return letter;
}
