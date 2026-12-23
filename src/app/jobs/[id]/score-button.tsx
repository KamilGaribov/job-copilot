"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { scoreJobAction, type ScoreState } from "../actions";

const IDLE: ScoreState = { status: "idle" };

export function ScoreButton({ jobId, label }: { jobId: number; label: string }) {
  const [state, formAction, pending] = useActionState(scoreJobAction, IDLE);
  return (
    <form action={formAction} className="flex flex-wrap items-center gap-3">
      <input type="hidden" name="jobId" value={jobId} />
      <Button type="submit" size="sm" variant="outline" disabled={pending}>
        {pending ? "Scoring… (about 10 s)" : label}
      </Button>
      {state.status !== "idle" && (
        <span role="status" className={state.status === "error" ? "text-sm text-destructive" : "text-sm text-muted-foreground"}>
          {state.message}
        </span>
      )}
    </form>
  );
}
