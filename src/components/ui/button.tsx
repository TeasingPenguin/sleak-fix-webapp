"use client";

import { Slot } from "radix-ui";
import type { ButtonHTMLAttributes, Ref } from "react";
import { cn } from "@/lib/cn";
import { Spinner } from "./spinner";

const VARIANTS = {
  primary: "bg-zinc-900 text-white shadow-sm hover:bg-zinc-800 active:bg-zinc-950",
  brand: "bg-brand-500 text-brand-950 shadow-sm hover:bg-brand-400 active:bg-brand-600",
  secondary: "bg-white text-zinc-900 ring-1 ring-inset ring-zinc-200 shadow-sm hover:bg-zinc-50 active:bg-zinc-100",
  ghost: "text-zinc-700 hover:bg-zinc-900/5 active:bg-zinc-900/10",
  danger: "bg-red-600 text-white shadow-sm hover:bg-red-500 active:bg-red-700",
  "danger-ghost": "text-red-600 hover:bg-red-50 active:bg-red-100",
} as const;

const SIZES = {
  sm: "h-8 gap-1.5 rounded-lg px-2.5 text-[13px]",
  md: "h-10 gap-2 rounded-xl px-3.5 text-sm",
  lg: "h-12 gap-2 rounded-2xl px-5 text-[15px]",
  icon: "size-9 rounded-xl",
  "icon-sm": "size-8 rounded-lg",
} as const;

export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: keyof typeof VARIANTS;
  size?: keyof typeof SIZES;
  /** Shows a spinner and blocks clicks while something is in flight. */
  loading?: boolean;
  /** Render the child element (a link, say) with button styling instead of a <button>. */
  asChild?: boolean;
  ref?: Ref<HTMLButtonElement>;
};

export function Button({ variant = "secondary", size = "md", loading = false, asChild = false, className, children, disabled, type, ...props }: ButtonProps) {
  const Comp = asChild ? Slot.Root : "button";
  return (
    <Comp
      {...(asChild ? {} : { type: type ?? "button" })}
      disabled={asChild ? undefined : disabled || loading}
      aria-busy={loading || undefined}
      className={cn(
        "relative inline-flex shrink-0 select-none items-center justify-center whitespace-nowrap font-medium transition-[background-color,box-shadow,transform,opacity] duration-150",
        "active:scale-[0.98] disabled:pointer-events-none disabled:opacity-50",
        VARIANTS[variant],
        SIZES[size],
        className,
      )}
      {...props}
    >
      {asChild ? (
        children
      ) : (
        <>
          {loading && (
            <span className="absolute inset-0 grid place-items-center">
              <Spinner className="size-4" />
            </span>
          )}
          <span className={cn("inline-flex items-center justify-center gap-[inherit]", loading && "invisible")}>{children}</span>
        </>
      )}
    </Comp>
  );
}
