import { asc, eq, isNull, max, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { profile, profileItems } from "@/db/schema";
import {
  PositioningSchema,
  ProfileSchema,
  ProfileSummarySchema,
  type Positioning,
  type Profile,
  type ProfileSummary,
} from "@/schemas/profile";

/** The app has exactly one profile row (see the profile_singleton check). */
export const PROFILE_ID = 1;

export interface ProfileItemView {
  id: number;
  text: string;
  context: string | null;
  skills: string[];
  position: number;
  hasEmbedding: boolean;
}

export interface ProfileView {
  fileName: string | null;
  rawTextLength: number;
  summary: ProfileSummary | null;
  positioning: Positioning | null;
  extractModel: string | null;
  extractPromptVersion: string | null;
  updatedAt: Date;
  items: ProfileItemView[];
}

export interface NewProfileItem {
  text: string;
  context: string | null;
  skills: string[];
  position: number;
}

export async function getProfileView(db: Db): Promise<ProfileView | null> {
  const [row] = await db
    .select({
      fileName: profile.fileName,
      // Only the length: the page never needs the CV text itself.
      rawTextLength: sql<number>`length(${profile.rawText})`.mapWith(Number),
      summary: profile.summary,
      positioning: profile.positioning,
      extractModel: profile.extractModel,
      extractPromptVersion: profile.extractPromptVersion,
      updatedAt: profile.updatedAt,
    })
    .from(profile)
    .where(eq(profile.id, PROFILE_ID));
  if (!row) return null;

  const items = await db
    .select({
      id: profileItems.id,
      text: profileItems.text,
      context: profileItems.context,
      skills: profileItems.skills,
      position: profileItems.position,
      // Vectors stay in the database; the UI only needs to know whether one exists.
      hasEmbedding: sql<boolean>`${profileItems.embedding} is not null`,
    })
    .from(profileItems)
    .where(eq(profileItems.profileId, PROFILE_ID))
    .orderBy(asc(profileItems.position), asc(profileItems.id));

  const summary = ProfileSummarySchema.safeParse(row.summary);
  const positioning = PositioningSchema.safeParse(row.positioning);
  return {
    ...row,
    summary: summary.success ? summary.data : null,
    positioning: positioning.success ? positioning.data : null,
    items,
  };
}

/** Replace the whole profile after a new CV upload: one transaction, old items removed. */
export async function replaceProfile(
  db: Db,
  input: {
    fileName: string;
    rawText: string;
    extracted: Profile;
    summary: ProfileSummary;
    extractModel: string;
    extractPromptVersion: string;
  },
  items: NewProfileItem[],
): Promise<void> {
  await db.transaction(async (tx) => {
    const values = { id: PROFILE_ID, ...input };
    await tx.insert(profile).values(values).onConflictDoUpdate({ target: profile.id, set: input });
    await tx.delete(profileItems).where(eq(profileItems.profileId, PROFILE_ID));
    if (items.length > 0) {
      await tx.insert(profileItems).values(items.map((item) => ({ ...item, profileId: PROFILE_ID })));
    }
  });
}

/** The untouched extraction output, used to reset the editable summary. */
export async function getExtractedProfile(db: Db): Promise<Profile | null> {
  const [row] = await db.select({ extracted: profile.extracted }).from(profile).where(eq(profile.id, PROFILE_ID));
  const parsed = ProfileSchema.safeParse(row?.extracted);
  return parsed.success ? parsed.data : null;
}

export async function updateProfileSummary(db: Db, summary: ProfileSummary): Promise<boolean> {
  const updated = await db
    .update(profile)
    .set({ summary })
    .where(eq(profile.id, PROFILE_ID))
    .returning({ id: profile.id });
  return updated.length > 0;
}

/** Kept across CV uploads: it is written by the user, not extracted from the CV. */
export async function updatePositioning(db: Db, positioning: Positioning): Promise<boolean> {
  const updated = await db
    .update(profile)
    .set({ positioning })
    .where(eq(profile.id, PROFILE_ID))
    .returning({ id: profile.id });
  return updated.length > 0;
}

export async function getItemsMissingEmbeddings(
  db: Db,
): Promise<Array<{ id: number; text: string; skills: string[] }>> {
  return db
    .select({ id: profileItems.id, text: profileItems.text, skills: profileItems.skills })
    .from(profileItems)
    .where(isNull(profileItems.embedding))
    .orderBy(asc(profileItems.position));
}

export async function setItemEmbeddings(
  db: Db,
  rows: Array<{ id: number; embedding: number[] }>,
): Promise<void> {
  await db.transaction(async (tx) => {
    for (const row of rows) {
      await tx.update(profileItems).set({ embedding: row.embedding }).where(eq(profileItems.id, row.id));
    }
  });
}

/** Editing text, context or skills invalidates the embedding; it is recomputed afterwards. */
export async function updateProfileItem(
  db: Db,
  id: number,
  patch: { text: string; context: string | null; skills: string[] },
): Promise<boolean> {
  const updated = await db
    .update(profileItems)
    .set({ ...patch, embedding: null })
    .where(eq(profileItems.id, id))
    .returning({ id: profileItems.id });
  return updated.length > 0;
}

export async function addProfileItem(
  db: Db,
  item: { text: string; context: string | null; skills: string[] },
): Promise<number> {
  const [last] = await db
    .select({ position: max(profileItems.position) })
    .from(profileItems)
    .where(eq(profileItems.profileId, PROFILE_ID));
  const [row] = await db
    .insert(profileItems)
    .values({ ...item, profileId: PROFILE_ID, position: (last?.position ?? -1) + 1 })
    .returning({ id: profileItems.id });
  if (!row) throw new Error("profile_items insert returned no row");
  return row.id;
}

export async function deleteProfileItem(db: Db, id: number): Promise<boolean> {
  const deleted = await db.delete(profileItems).where(eq(profileItems.id, id)).returning({ id: profileItems.id });
  return deleted.length > 0;
}
