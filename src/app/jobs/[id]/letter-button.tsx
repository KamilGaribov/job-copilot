"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { generateLetterAction, type LetterState } from "../actions";

const IDLE: LetterState = { status: "idle" };

export function LetterButton({ jobId, label }: { jobId: number; label: string }) {
  const [state, formAction, pending] = useActionState(generateLetterAction, IDLE);
  return (
    <form action={formAction} className="flex flex-wrap items-center gap-3">
      <input type="hidden" name="jobId" value={jobId} />
      <Button type="submit" size="sm" variant="outline" disabled={pending}>
        {pending ? "Writing… (20–40 s)" : label}
      </Button>
      {state.status !== "idle" && (
        <span role="status" className={state.status === "error" ? "text-sm text-destructive" : "text-sm text-muted-foreground"}>
          {state.message}
        </span>
      )}
    </form>
  );
}
