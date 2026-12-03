"use client";

import { motion } from "motion/react";
import { cn } from "@/lib/cn";

/** An on/off switch. `label` is read to screen readers; put visible wording beside it. */
export function Switch({ checked, onChange, label, disabled, testId, className }: { checked: boolean; onChange: (next: boolean) => void; label: string; disabled?: boolean; testId?: string; className?: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      data-testid={testId}
      onClick={() => onChange(!checked)}
      className={cn(
        "relative inline-flex h-6 w-[42px] shrink-0 items-center rounded-full p-0.5 transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 disabled:opacity-60",
        checked ? "bg-emerald-500" : "bg-zinc-300",
        className,
      )}
    >
      <motion.span className="block size-5 rounded-full bg-white shadow-sm" initial={false} animate={{ x: checked ? 18 : 0 }} transition={{ type: "spring", stiffness: 520, damping: 34 }} />
    </button>
  );
}
