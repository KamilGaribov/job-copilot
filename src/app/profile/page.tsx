import { connection } from "next/server";
import { Suspense } from "react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { getDb } from "@/db/client";
import { getProfileView, type ProfileView } from "@/db/queries/profile";
import { AddItemForm, CvUploadForm, EmbedMissingButton, PositioningForm, ProfileItemRow, SummaryForm } from "./forms";

export default function ProfilePage() {
  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Profile</h1>
        <p className="text-sm text-muted-foreground">
          Your CV, turned into a structured profile. Each item below is a fact the scorer matches against and the only
          thing a cover letter may cite.
        </p>
      </div>
      <Suspense fallback={<p className="text-sm text-muted-foreground">Loading profile…</p>}>
        <ProfileContent />
      </Suspense>
    </div>
  );
}

async function ProfileContent() {
  await connection();
  const view = await getProfileView(getDb());

  return (
    <>
      <CvCard view={view} />
      {view && (
        <>
          <Card>
            <CardHeader>
              <CardTitle>Summary</CardTitle>
              <CardDescription>Extracted from the CV. Edit freely; edits are kept until the next upload.</CardDescription>
            </CardHeader>
            <CardContent>
              <SummaryForm summary={view.summary} />
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Positioning</CardTitle>
              <CardDescription>
                How you want to be presented. Scoring reads it for fit, and cover letters use it for angle and tone. It is
                not a source of facts: every claim in a letter must still cite a profile item below. Kept when you
                replace the CV.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <PositioningForm positioning={view.positioning} />
            </CardContent>
          </Card>
          <ItemsCard items={view.items} />
        </>
      )}
    </>
  );
}

function CvCard({ view }: { view: ProfileView | null }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>CV</CardTitle>
        <CardDescription>
          {view ? (
            <span className="flex flex-wrap items-center gap-2">
              <span>
                {view.fileName ?? "CV"} · {view.rawTextLength.toLocaleString("en-US")} characters · updated{" "}
                {view.updatedAt.toISOString().slice(0, 16).replace("T", " ")} UTC
              </span>
              {view.extractModel && <Badge variant="secondary">{view.extractModel}</Badge>}
              {view.extractPromptVersion && <Badge variant="outline">{view.extractPromptVersion}</Badge>}
            </span>
          ) : (
            "No CV yet. Upload a text-based PDF (not a scan). It is parsed locally, then sent to the extraction model."
          )}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <CvUploadForm hasProfile={view !== null} />
      </CardContent>
    </Card>
  );
}

function ItemsCard({ items }: { items: ProfileView["items"] }) {
  const missing = items.filter((item) => !item.hasEmbedding).length;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Profile items ({items.length})</CardTitle>
        <CardDescription>
          One per CV bullet. Edited items are re-embedded automatically. The number on the left is the id cover letters
          cite.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {missing > 0 && <EmbedMissingButton missing={missing} />}
        <div className="divide-y">
          {items.map((item) => (
            <ProfileItemRow key={item.id} item={item} />
          ))}
        </div>
        <div className="border-t pt-4">
          <p className="mb-2 text-sm font-medium">Add an item</p>
          <AddItemForm />
        </div>
      </CardContent>
    </Card>
  );
}
