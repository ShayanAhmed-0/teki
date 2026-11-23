"use client";

import { useEffect, useRef, useState } from "react";
import { FORMAT_LABELS, type ExportFormat } from "@/lib/download";
import { Icon } from "./ui";

/**
 * "Export" button with a small menu of file formats. `onPick` does the download; errors show under the menu
 * for a few seconds.
 */
export default function ExportMenu({
  formats,
  onPick,
  label = "Export",
  title = "Download as a file",
  align = "right",
  className = "",
  compact = false,
}: {
  /** Phones: icon only (the label shows from sm: up). */
  compact?: boolean;
  formats: ExportFormat[];
  onPick: (format: ExportFormat) => Promise<void>;
  label?: string;
  title?: string;
  align?: "left" | "right";
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<ExportFormat | null>(null);
  const [error, setError] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !root.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open]);

  async function pick(f: ExportFormat) {
    setOpen(false);
    setBusy(f);
    setError(null);
    try {
      await onPick(f);
    } catch (err) {
      setError((err as Error).message || "Export failed.");
      setTimeout(() => setError(null), 5000);
    } finally {
      setBusy(null);
    }
  }

  return (
    <div ref={root} className={`relative ${className}`}>
      <button
        type="button"
        title={title}
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={busy !== null}
        onClick={() => setOpen((o) => !o)}
        aria-label={label}
        className="flex items-center gap-1 rounded-md px-1.5 py-1 text-[11px] text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100 disabled:opacity-60"
      >
        <Icon name={busy ? "refresh" : "download"} size={13} className={busy ? "animate-spin" : ""} />
        <span className={compact ? "hidden sm:inline" : ""}>{busy ? `Preparing ${FORMAT_LABELS[busy].split(" ")[0]}…` : label}</span>
      </button>
      {open && (
        <div role="menu" className={`absolute top-full z-30 mt-1 min-w-36 rounded-lg border border-zinc-800 bg-zinc-900 p-1 shadow-xl shadow-black/40 ${align === "right" ? "right-0" : "left-0"}`}>
          {formats.map((f) => (
            <button
              key={f}
              type="button"
              role="menuitem"
              onClick={() => void pick(f)}
              className="block w-full rounded-md px-2.5 py-1.5 text-left text-xs whitespace-nowrap text-zinc-300 hover:bg-zinc-800 hover:text-zinc-100"
            >
              {FORMAT_LABELS[f]}
            </button>
          ))}
        </div>
      )}
      {error && <div className={`absolute top-full z-30 mt-1 w-64 max-w-[calc(100vw-2rem)] rounded-lg bg-red-500/15 px-2.5 py-1.5 text-xs text-red-300 ring-1 ring-red-500/30 ${align === "right" ? "right-0" : "left-0"}`}>{error}</div>}
    </div>
  );
}
