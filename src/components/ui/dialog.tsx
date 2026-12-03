"use client";

import { X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { Dialog as RadixDialog, VisuallyHidden } from "radix-ui";
import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

const SPRING = { type: "spring", stiffness: 420, damping: 36, mass: 0.9 } as const;

type DialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Read to screen readers; shown nowhere unless you render it yourself. */
  title: string;
  description?: string;
  children: ReactNode;
  className?: string;
  /**
   * `modal` is a centred card that becomes a full-height sheet on phones.
   * `drawer` slides in from the right.
   * `sheet` rises from the bottom on every screen size.
   */
  variant?: "modal" | "drawer" | "sheet";
  /** Hide the built-in close button when the content draws its own. */
  hideClose?: boolean;
  /** For forms with unsaved input: clicking the backdrop or pressing Escape won't close it. */
  sticky?: boolean;
};

/**
 * An accessible dialog (focus trap, Escape, scroll lock from Radix) with
 * enter and exit animation. Content is only mounted while open.
 */
export function Dialog({ open, onOpenChange, title, description, children, className, variant = "modal", hideClose = false, sticky = false }: DialogProps) {
  const motionProps =
    variant === "drawer"
      ? { initial: { x: "100%" }, animate: { x: 0 }, exit: { x: "100%" } }
      : variant === "sheet"
        ? { initial: { y: "100%" }, animate: { y: 0 }, exit: { y: "100%" } }
        : { initial: { opacity: 0, y: 24, scale: 0.97 }, animate: { opacity: 1, y: 0, scale: 1 }, exit: { opacity: 0, y: 16, scale: 0.98 } };

  return (
    <RadixDialog.Root open={open} onOpenChange={onOpenChange}>
      <AnimatePresence>
        {open && (
          <RadixDialog.Portal forceMount>
            <RadixDialog.Overlay asChild forceMount>
              <motion.div
                className="fixed inset-0 z-50 bg-zinc-950/40 backdrop-blur-[2px]"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.2 }}
              />
            </RadixDialog.Overlay>
            <div
              className={cn(
                "pointer-events-none fixed inset-0 z-50 flex",
                variant === "modal" && "items-end justify-center sm:items-center sm:p-6",
                variant === "drawer" && "justify-end",
                variant === "sheet" && "items-end justify-center",
              )}
            >
              <RadixDialog.Content
                asChild
                forceMount
                aria-describedby={description ? undefined : undefined}
                onInteractOutside={sticky ? (event) => event.preventDefault() : undefined}
                // A stray Escape shouldn't throw away a half-filled form; Cancel is always on screen. And an
                // Escape pressed inside something that has its own use for it (a figure being typed over,
                // marked `data-own-escape`) belongs to that, not to the window it happens to be sitting in.
                onEscapeKeyDown={(event) => {
                  if (sticky || (event.target instanceof Element && event.target.closest("[data-own-escape]"))) event.preventDefault();
                }}
                onOpenAutoFocus={(event) => {
                  // Don't pop the keyboard open on phones, or jump focus to the close button.
                  event.preventDefault();
                  (event.currentTarget as HTMLElement | null)?.focus();
                }}
              >
                <motion.div
                  tabIndex={-1}
                  {...motionProps}
                  transition={SPRING}
                  className={cn(
                    "pointer-events-auto relative flex max-h-full flex-col overflow-hidden bg-white shadow-pop outline-none",
                    variant === "modal" && "h-[94dvh] w-full rounded-t-3xl sm:h-auto sm:max-h-[min(880px,92dvh)] sm:rounded-3xl",
                    variant === "drawer" && "h-full w-full max-w-[480px] sm:rounded-l-3xl",
                    variant === "sheet" && "max-h-[92dvh] w-full max-w-xl rounded-t-3xl",
                    className,
                  )}
                >
                  <VisuallyHidden.Root>
                    <RadixDialog.Title>{title}</RadixDialog.Title>
                    <RadixDialog.Description>{description ?? title}</RadixDialog.Description>
                  </VisuallyHidden.Root>
                  {children}
                  {!hideClose && (
                    <RadixDialog.Close
                      aria-label="Close"
                      className="absolute right-3 top-3 z-20 grid size-9 place-items-center rounded-full bg-white/90 text-zinc-600 shadow-sm ring-1 ring-zinc-900/5 backdrop-blur transition-colors hover:bg-white hover:text-zinc-900"
                    >
                      <X className="size-[18px]" />
                    </RadixDialog.Close>
                  )}
                </motion.div>
              </RadixDialog.Content>
            </div>
          </RadixDialog.Portal>
        )}
      </AnimatePresence>
    </RadixDialog.Root>
  );
}

/** A standard dialog header: title, optional supporting line. Leaves room for the close button. */
export function DialogHeader({ title, subtitle, children, className }: { title: ReactNode; subtitle?: ReactNode; children?: ReactNode; className?: string }) {
  return (
    <header className={cn("shrink-0 border-b border-zinc-100 px-5 pb-4 pt-5 pr-14 sm:px-6", className)}>
      <h2 className="text-lg font-semibold tracking-tight text-zinc-900">{title}</h2>
      {subtitle && <p className="mt-0.5 text-sm text-zinc-500">{subtitle}</p>}
      {children}
    </header>
  );
}

/** A yes/no question before something that can't be undone. */
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  body,
  confirmLabel,
  onConfirm,
  loading,
  tone = "danger",
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  body: ReactNode;
  confirmLabel: string;
  onConfirm: () => void;
  loading?: boolean;
  tone?: "danger" | "primary";
}) {
  return (
    // A short question doesn't need the whole screen: on a phone it sits at the bottom, as tall as its words.
    <Dialog open={open} onOpenChange={onOpenChange} title={title} hideClose className="h-auto sm:max-w-sm" variant="modal">
      <div className="h-auto p-6 pb-safe">
        <h2 className="text-base font-semibold text-zinc-900">{title}</h2>
        <div className="mt-1.5 text-sm leading-relaxed text-zinc-600">{body}</div>
        <div className="mt-6 flex justify-end gap-2">
          <button type="button" onClick={() => onOpenChange(false)} className="h-10 rounded-xl px-3.5 text-sm font-medium text-zinc-700 hover:bg-zinc-100">
            Cancel
          </button>
          <button
            type="button"
            disabled={loading}
            onClick={onConfirm}
            className={cn(
              "h-10 rounded-xl px-4 text-sm font-medium text-white shadow-sm transition-colors disabled:opacity-60",
              tone === "danger" ? "bg-red-600 hover:bg-red-500" : "bg-zinc-900 hover:bg-zinc-800",
            )}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </Dialog>
  );
}
