"use client";

import Link from "next/link";
import { useActionState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { HOURS_LABELS } from "../format";
import { pasteJobAction, type PasteState } from "./actions";

const IDLE: PasteState = { status: "idle" };

export function PasteJobForm() {
  const [state, formAction, pending] = useActionState(pasteJobAction, IDLE);

  return (
    <div className="flex flex-col gap-6">
      <form action={formAction} className="flex flex-col gap-4">
        <div className="flex flex-col gap-2">
          <Label htmlFor="text">Posting text</Label>
          <Textarea
            id="text"
            name="text"
            rows={14}
            required
            minLength={200}
            maxLength={60_000}
            disabled={pending}
            placeholder="Copy the whole posting from the job site and paste it here: title, company, location, description, pay."
          />
        </div>
        <div className="grid gap-4 md:grid-cols-3">
          <div className="flex flex-col gap-2">
            <Label htmlFor="url">Link (optional)</Label>
            <Input id="url" name="url" type="url" maxLength={2_000} disabled={pending} placeholder="https://djinni.co/jobs/…" />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="title">Title (optional)</Label>
            <Input id="title" name="title" maxLength={300} disabled={pending} />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="company">Company (optional)</Label>
            <Input id="company" name="company" maxLength={200} disabled={pending} />
          </div>
        </div>
        <div className="flex items-center gap-3">
          <Button type="submit" disabled={pending}>
            {pending ? "Reading the posting… (about 5 s)" : "Save and check"}
          </Button>
          <span className="text-xs text-muted-foreground">
            Runs the same normalization and hard filters as collected jobs.
          </span>
        </div>
      </form>
      <PasteResult state={state} />
    </div>
  );
}

function PasteResult({ state }: { state: PasteState }) {
  if (state.status === "idle") return null;
  if (state.status === "error") {
    return (
      <p role="status" className="text-sm text-destructive">
        {state.message}
      </p>
    );
  }

  const { result } = state;
  return (
    <div role="status" className="flex flex-col gap-2 rounded-lg border p-4">
      <p className="text-sm text-muted-foreground">
        {result.status === "existing" ? "Already in the list" : "Saved"}
        {result.costUsd > 0 && ` · normalized for $${result.costUsd.toFixed(4)}`}
      </p>
      <p className="font-medium">
        {result.title}
        {result.company && <span className="text-muted-foreground"> — {result.company}</span>}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant={result.passed ? "default" : "destructive"}>{result.passed ? "Passed the filters" : "Filtered out"}</Badge>
        {result.hoursFit && <Badge variant="outline">Hours: {HOURS_LABELS[result.hoursFit]}</Badge>}
      </div>
      {result.reasons.length > 0 && (
        <ul className="text-sm text-destructive">
          {result.reasons.map((reason) => (
            <li key={reason}>✗ {reason}</li>
          ))}
        </ul>
      )}
      {result.warnings.length > 0 && (
        <ul className="text-sm text-amber-700 dark:text-amber-400">
          {result.warnings.map((warning) => (
            <li key={warning}>! {warning}</li>
          ))}
        </ul>
      )}
      <Link href={`/jobs?view=all&q=${encodeURIComponent(result.title)}`} className="text-sm hover:underline">
        Show it in the list →
      </Link>
    </div>
  );
}
