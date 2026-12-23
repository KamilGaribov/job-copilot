"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { saveNotesAction, type NotesState } from "../actions";

const IDLE: NotesState = { status: "idle" };

export function NotesForm({ jobId, notes }: { jobId: number; notes: string | null }) {
  const [state, formAction, pending] = useActionState(saveNotesAction, IDLE);
  return (
    <form action={formAction} className="flex flex-col gap-2">
      <input type="hidden" name="jobId" value={jobId} />
      <label htmlFor={`notes-${jobId}`} className="text-sm font-medium">
        Notes
      </label>
      <Textarea
        id={`notes-${jobId}`}
        name="notes"
        defaultValue={notes ?? ""}
        rows={4}
        maxLength={5000}
        placeholder="Recruiter name, what you sent, next step…"
      />
      <div className="flex items-center gap-3">
        <Button type="submit" size="sm" variant="outline" disabled={pending}>
          {pending ? "Saving…" : "Save notes"}
        </Button>
        {state.status === "saved" && <span role="status" className="text-sm text-muted-foreground">Saved.</span>}
        {state.status === "error" && <span role="status" className="text-sm text-destructive">{state.message}</span>}
      </div>
    </form>
  );
}
