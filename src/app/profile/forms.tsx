"use client";

import { startTransition, useActionState, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { ProfileItemView } from "@/db/queries/profile";
import type { Positioning, ProfileSummary } from "@/schemas/profile";
import { IDLE, type ActionState } from "./action-state";
import {
  addItemAction,
  deleteItemAction,
  embedMissingAction,
  resetSummaryAction,
  saveItemAction,
  savePositioningAction,
  saveSummaryAction,
  uploadCvAction,
} from "./actions";

function ActionMessage({ state }: { state: ActionState }) {
  if (state.status === "idle") return null;
  return (
    <p
      role="status"
      className={state.status === "error" ? "text-sm text-destructive" : "text-sm text-muted-foreground"}
    >
      {state.message}
    </p>
  );
}

export function CvUploadForm({ hasProfile }: { hasProfile: boolean }) {
  const [state, formAction, pending] = useActionState(uploadCvAction, IDLE);
  return (
    <form action={formAction} className="flex flex-col gap-3">
      <div className="flex flex-col gap-2">
        <Label htmlFor="cv">CV (PDF, max 5 MB)</Label>
        <Input id="cv" name="cv" type="file" accept="application/pdf" required disabled={pending} />
      </div>
      <div className="flex items-center gap-3">
        <Button type="submit" disabled={pending}>
          {pending ? "Extracting… (about 10 s)" : hasProfile ? "Replace CV" : "Upload & extract"}
        </Button>
        {hasProfile && !pending && (
          <span className="text-xs text-muted-foreground">Replacing removes all current items and edits.</span>
        )}
      </div>
      <ActionMessage state={state} />
    </form>
  );
}

const joinList = (values: string[]) => values.join(", ");

const RESET = "reset";

export function SummaryForm({ summary }: { summary: ProfileSummary | null }) {
  const [state, dispatch, pending] = useActionState(
    (prev: ActionState, payload: FormData | typeof RESET) =>
      payload === RESET ? resetSummaryAction() : saveSummaryAction(prev, payload),
    IDLE,
  );

  const reset = () => {
    if (!window.confirm("Replace the summary with the values extracted from the CV?")) return;
    startTransition(() => dispatch(RESET));
  };

  return (
    <form action={dispatch} className="grid gap-4 md:grid-cols-2">
      {/*
        The fields are uncontrolled, so a new defaultValue alone does not
        change what is on screen. Keying them on the saved summary remounts
        them whenever it changes (CV replaced, reset, saved), while the form
        itself, and with it the action message, stays mounted.
      */}
      <div key={JSON.stringify(summary)} className="contents">
        <div className="flex flex-col gap-2">
          <Label htmlFor="yearsExperience">Years of experience</Label>
          <Input
            id="yearsExperience"
            name="yearsExperience"
            inputMode="decimal"
            defaultValue={summary?.yearsExperience ?? ""}
          />
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="titles">Titles (comma separated)</Label>
          <Input id="titles" name="titles" defaultValue={joinList(summary?.titles ?? [])} />
        </div>
        <div className="flex flex-col gap-2 md:col-span-2">
          <Label htmlFor="coreSkills">Core skills</Label>
          <Textarea id="coreSkills" name="coreSkills" rows={4} defaultValue={joinList(summary?.coreSkills ?? [])} />
        </div>
        <div className="flex flex-col gap-2 md:col-span-2">
          <Label htmlFor="aiSkills">AI skills</Label>
          <Textarea id="aiSkills" name="aiSkills" rows={2} defaultValue={joinList(summary?.aiSkills ?? [])} />
        </div>
      </div>
      <div className="flex items-center gap-3 md:col-span-2">
        <Button type="submit" variant="secondary" disabled={pending}>
          {pending ? "Saving…" : "Save summary"}
        </Button>
        <Button type="button" variant="ghost" onClick={reset} disabled={pending || !summary}>
          Reset to CV values
        </Button>
        <ActionMessage state={state} />
      </div>
    </form>
  );
}

export function PositioningForm({ positioning }: { positioning: Positioning | null }) {
  const [state, formAction, pending] = useActionState(savePositioningAction, IDLE);
  return (
    <form action={formAction} className="flex flex-col gap-4">
      <div key={JSON.stringify(positioning)} className="contents">
        <div className="flex flex-col gap-2">
          <Label htmlFor="aboutMe">About me</Label>
          <Textarea
            id="aboutMe"
            name="aboutMe"
            rows={6}
            maxLength={4_000}
            defaultValue={positioning?.aboutMe ?? ""}
            placeholder="How you work and what makes you different, in your own words."
          />
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="targetRoles">Target roles (comma separated)</Label>
          <Input
            id="targetRoles"
            name="targetRoles"
            defaultValue={joinList(positioning?.targetRoles ?? [])}
            placeholder="Product Engineer, Founding Engineer"
          />
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="goals">Goals</Label>
          <Textarea id="goals" name="goals" rows={3} maxLength={2_000} defaultValue={positioning?.goals ?? ""} />
        </div>
      </div>
      <div className="flex items-center gap-3">
        <Button type="submit" variant="secondary" disabled={pending}>
          {pending ? "Saving…" : "Save positioning"}
        </Button>
        <ActionMessage state={state} />
      </div>
    </form>
  );
}

function ItemFields({ item }: { item?: Pick<ProfileItemView, "text" | "context" | "skills"> }) {
  return (
    <>
      <Textarea name="text" rows={3} required maxLength={1000} defaultValue={item?.text} placeholder="Achievement" />
      <div className="grid gap-2 md:grid-cols-2">
        <Input name="context" defaultValue={item?.context ?? ""} placeholder="Role and company (optional)" />
        <Input name="skills" defaultValue={joinList(item?.skills ?? [])} placeholder="Skills, comma separated" />
      </div>
    </>
  );
}

export function ProfileItemRow({ item }: { item: ProfileItemView }) {
  const [editing, setEditing] = useState(false);
  const [state, formAction, pending] = useActionState(async (prev: ActionState, formData: FormData) => {
    const result = await saveItemAction(prev, formData);
    if (result.status === "success") setEditing(false);
    return result;
  }, IDLE);

  if (editing) {
    return (
      <form action={formAction} className="flex flex-col gap-2 py-3">
        <input type="hidden" name="id" value={item.id} />
        <ItemFields item={item} />
        <div className="flex items-center gap-2">
          <Button type="submit" size="sm" disabled={pending}>
            {pending ? "Saving…" : "Save"}
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => setEditing(false)} disabled={pending}>
            Cancel
          </Button>
          <ActionMessage state={state} />
        </div>
      </form>
    );
  }

  return (
    <div className="flex items-start gap-4 py-3">
      <span className="w-6 shrink-0 pt-0.5 text-right font-mono text-xs text-muted-foreground">{item.id}</span>
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <p className="text-sm">{item.text}</p>
        {item.context && <p className="text-xs text-muted-foreground">{item.context}</p>}
        <div className="flex flex-wrap gap-1">
          {item.skills.map((skill) => (
            <Badge key={skill} variant="outline">
              {skill}
            </Badge>
          ))}
          <Badge variant={item.hasEmbedding ? "secondary" : "destructive"}>
            {item.hasEmbedding ? "embedded" : "no embedding"}
          </Badge>
        </div>
        <ActionMessage state={state} />
      </div>
      <div className="flex shrink-0 gap-1">
        <Button type="button" size="sm" variant="ghost" onClick={() => setEditing(true)}>
          Edit
        </Button>
        <form
          action={deleteItemAction}
          onSubmit={(event) => {
            if (!window.confirm("Delete this item?")) event.preventDefault();
          }}
        >
          <input type="hidden" name="id" value={item.id} />
          <Button type="submit" size="sm" variant="ghost" className="text-destructive">
            Delete
          </Button>
        </form>
      </div>
    </div>
  );
}

export function AddItemForm() {
  const [formKey, setFormKey] = useState(0);
  const [state, formAction, pending] = useActionState(async (prev: ActionState, formData: FormData) => {
    const result = await addItemAction(prev, formData);
    // Remount the form to clear its fields after a successful add.
    if (result.status === "success") setFormKey((key) => key + 1);
    return result;
  }, IDLE);

  return (
    <form key={formKey} action={formAction} className="flex flex-col gap-2">
      <ItemFields />
      <div className="flex items-center gap-3">
        <Button type="submit" size="sm" variant="secondary" disabled={pending}>
          {pending ? "Adding…" : "Add item"}
        </Button>
        <ActionMessage state={state} />
      </div>
    </form>
  );
}

export function EmbedMissingButton({ missing }: { missing: number }) {
  const [state, formAction, pending] = useActionState(embedMissingAction, IDLE);
  return (
    <form action={formAction} className="flex items-center gap-3">
      <Button type="submit" size="sm" disabled={pending}>
        {pending ? "Embedding…" : `Compute ${missing} missing embedding(s)`}
      </Button>
      <ActionMessage state={state} />
    </form>
  );
}
