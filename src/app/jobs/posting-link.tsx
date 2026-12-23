"use client";

import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { clearOpenedAction } from "./actions";

/**
 * The link to a posting at its source. It goes through /jobs/[id]/open, which records the
 * open and redirects, so the "Opened" mark is saved even for a middle-click. The mark shows
 * at once here, without waiting for a page refresh.
 */
export function PostingLink({
  jobId,
  label,
  openedLabel,
  className,
}: {
  jobId: number;
  label: string;
  /** "Opened 24 Dec", formatted on the server; null when never opened. */
  openedLabel: string | null;
  className?: string;
}) {
  const [justOpened, setJustOpened] = useState(false);
  const opened = openedLabel !== null || justOpened;
  const markOpened = () => setJustOpened(true);

  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      {/* No noreferrer: boards such as Remote OK ask for a link back they can see. */}
      <a
        href={`/jobs/${jobId}/open`}
        target="_blank"
        rel="noopener"
        onClick={markOpened}
        onAuxClick={markOpened}
        className={cn("text-sm hover:underline", className)}
      >
        {label} ↗
      </a>
      {opened && (
        <span className="inline-flex items-center gap-1">
          <Badge variant="secondary" title="You opened this posting from the app. For you, that means you applied.">
            ✓ {openedLabel ?? "Opened"}
          </Badge>
          <form action={clearOpenedAction} onSubmit={() => setJustOpened(false)}>
            <input type="hidden" name="jobId" value={jobId} />
            <button type="submit" className="text-xs text-muted-foreground hover:text-foreground" title="Remove the mark">
              undo
            </button>
          </form>
        </span>
      )}
    </span>
  );
}
