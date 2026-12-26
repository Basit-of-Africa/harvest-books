"use client";
import { useState } from "react";
import { Check, Copy } from "lucide-react";

/** A read-only value with a Copy button. Works without the clipboard API: the text can still be selected. */
export function CopyField({ value, label }: { value: string; label: string }) {
  const [done, setDone] = useState(false);
  return (
    <div className="copyfield">
      <input readOnly value={value} aria-label={label} onFocus={(e) => e.currentTarget.select()} />
      <button type="button" className="ghost" onClick={async () => {
        try { await navigator.clipboard.writeText(value); setDone(true); setTimeout(() => setDone(false), 2000); } catch { /* the field stays selectable */ }
      }}>{done ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}<span>{done ? "Copied" : "Copy"}</span></button>
      <span className="sr-only" role="status">{done ? "Link copied" : ""}</span>
    </div>
  );
}
