"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";

export function CopyButton({ text, label = "Copy" }: { text: string; label?: string }) {
  const [copied, setCopied] = useState<"idle" | "done" | "failed">("idle");
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied("done");
    } catch {
      // Clipboard access needs a secure context (localhost counts) and permission.
      setCopied("failed");
    }
    setTimeout(() => setCopied("idle"), 2000);
  };
  return (
    <Button type="button" size="sm" variant="outline" onClick={copy}>
      {copied === "done" ? "Copied" : copied === "failed" ? "Copy failed: select the text" : label}
    </Button>
  );
}
