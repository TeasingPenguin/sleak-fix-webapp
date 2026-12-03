"use client";

import { motion } from "motion/react";
import { useId, type ReactNode } from "react";
import { cn } from "@/lib/cn";

/**
 * A pill of mutually exclusive options. The highlight slides between them.
 * Arrow keys move the selection, as they would in a radio group.
 */
export function Segmented<T extends string>({
  value,
  onChange,
  options,
  label,
  size = "md",
  className,
  itemClassName,
  tone = "light",
}: {
  value: T;
  onChange: (value: T) => void;
  options: { value: T; label: ReactNode; icon?: ReactNode; count?: number }[];
  /** Accessible name for the group. */
  label: string;
  size?: "sm" | "md";
  className?: string;
  /** Extra classes for each option, for a switch that has to squeeze onto a phone. */
  itemClassName?: string;
  tone?: "light" | "dark";
}) {
  const groupId = useId();
  const move = (delta: number) => {
    const index = options.findIndex((o) => o.value === value);
    const next = options[(index + delta + options.length) % options.length];
    onChange(next.value);
    requestAnimationFrame(() => document.getElementById(`${groupId}-${next.value}`)?.focus());
  };

  return (
    <div
      role="radiogroup"
      aria-label={label}
      className={cn("relative inline-flex rounded-full p-1", tone === "dark" ? "bg-zinc-900" : "bg-zinc-900/[0.06]", className)}
      onKeyDown={(event) => {
        if (event.key === "ArrowRight" || event.key === "ArrowDown") {
          event.preventDefault();
          move(1);
        } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
          event.preventDefault();
          move(-1);
        }
      }}
    >
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <button
            key={option.value}
            id={`${groupId}-${option.value}`}
            type="button"
            role="radio"
            aria-checked={selected}
            tabIndex={selected ? 0 : -1}
            onClick={() => onChange(option.value)}
            className={cn(
              "relative z-0 inline-flex flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-full font-medium transition-colors duration-200",
              size === "sm" ? "h-7 px-3 text-[12.5px]" : "h-8 px-3.5 text-[13px]",
              tone === "dark" ? (selected ? "text-zinc-900" : "text-zinc-400 hover:text-white") : selected ? "text-zinc-900" : "text-zinc-500 hover:text-zinc-800",
              itemClassName,
            )}
          >
            {selected && (
              <motion.span
                layoutId={`${groupId}-thumb`}
                className="absolute inset-0 -z-10 rounded-full bg-white shadow-[0_1px_2px_rgb(24_24_27/0.12),0_2px_8px_-2px_rgb(24_24_27/0.14)]"
                transition={{ type: "spring", stiffness: 520, damping: 40 }}
              />
            )}
            {option.icon}
            {option.label}
            {option.count !== undefined && (
              <span className={cn("tabular-nums text-[11px]", selected ? "text-zinc-500" : "text-zinc-400")}>{option.count}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}
