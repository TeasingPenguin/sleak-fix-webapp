"use client";

import { Check } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

const CONTENT =
  "z-[60] min-w-[220px] max-w-[min(340px,calc(100vw-16px))] origin-[var(--radix-dropdown-menu-content-transform-origin)] animate-fade-in rounded-2xl bg-white p-1.5 shadow-pop ring-1 ring-zinc-900/5";

/** A dropdown menu. Give it a trigger element and `MenuItem`s. */
export function Menu({ trigger, children, align = "end", label }: { trigger: ReactNode; children: ReactNode; align?: "start" | "center" | "end"; label?: string }) {
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>{trigger}</DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align={align} sideOffset={8} collisionPadding={8} className={cn(CONTENT, "scroll-slim max-h-[min(460px,var(--radix-dropdown-menu-content-available-height))] overflow-y-auto")}>
          {label && <DropdownMenu.Label className="px-2.5 pb-1 pt-1.5 text-[11px] font-medium uppercase tracking-wider text-zinc-400">{label}</DropdownMenu.Label>}
          {children}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

export function MenuItem({
  children,
  icon,
  hint,
  onSelect,
  tone = "default",
  selected,
  disabled,
  testId,
}: {
  children: ReactNode;
  icon?: ReactNode;
  /** A second, quieter line. */
  hint?: ReactNode;
  onSelect: () => void;
  tone?: "default" | "danger";
  /** Shows a tick, for menus that pick one of several. */
  selected?: boolean;
  disabled?: boolean;
  testId?: string;
}) {
  return (
    <DropdownMenu.Item
      disabled={disabled}
      onSelect={onSelect}
      data-testid={testId}
      className={cn(
        "flex cursor-pointer select-none items-center gap-2.5 rounded-xl px-2.5 py-2 text-[13.5px] outline-none transition-colors data-[disabled]:pointer-events-none data-[disabled]:opacity-40",
        tone === "danger" ? "text-red-600 data-[highlighted]:bg-red-50" : "text-zinc-800 data-[highlighted]:bg-zinc-100",
      )}
    >
      {icon && <span className={cn("shrink-0", tone === "danger" ? "text-red-500" : "text-zinc-500")}>{icon}</span>}
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium">{children}</span>
        {hint && <span className="block truncate text-[12px] font-normal text-zinc-500">{hint}</span>}
      </span>
      {selected && <Check className="size-4 shrink-0 text-brand-600" />}
    </DropdownMenu.Item>
  );
}

export function MenuSeparator() {
  return <DropdownMenu.Separator className="mx-1 my-1.5 h-px bg-zinc-100" />;
}
