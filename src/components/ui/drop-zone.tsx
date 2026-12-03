"use client";

import { useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/cn";

/**
 * Somewhere to put files: drag them on from a computer, or press it to choose
 * them, which on a phone opens its photos, camera and files.
 */
export function DropZone({ accept, multiple = false, disabled = false, onFiles, label, testId, className, children }: { accept: string; multiple?: boolean; disabled?: boolean; onFiles: (files: File[]) => void; label: string; testId: string; className?: string; children: ReactNode }) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const take = (list: FileList | null) => {
    const files = Array.from(list ?? []);
    if (files.length > 0 && !disabled) onFiles(multiple ? files : files.slice(0, 1));
  };
  return (
    <div
      className="relative"
      onDragOver={(event) => {
        // Stopped even when busy, or the browser would leave the page to open the file.
        event.preventDefault();
        setOver(!disabled);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false);
      }}
      onDrop={(event) => {
        event.preventDefault();
        setOver(false);
        take(event.dataTransfer.files);
      }}
      data-testid={`${testId}-drop`}
    >
      <button
        type="button"
        aria-label={label}
        disabled={disabled}
        onClick={() => input.current?.click()}
        className={cn("flex w-full items-center justify-center gap-2 rounded-xl border border-dashed px-3 py-4 text-[13px] font-medium transition-colors disabled:opacity-60", over ? "border-brand-500 bg-brand-50 text-brand-800" : "border-zinc-300 text-zinc-700 hover:border-zinc-400 hover:bg-zinc-50", className)}
        data-testid={testId}
      >
        {children}
      </button>
      <input
        ref={input}
        type="file"
        accept={accept}
        multiple={multiple}
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(event) => {
          take(event.target.files);
          // So the same file can be chosen again after a problem.
          event.target.value = "";
        }}
        data-testid={`${testId}-file`}
      />
    </div>
  );
}
