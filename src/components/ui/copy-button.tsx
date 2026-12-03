"use client";

import { Check, Copy } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { cn } from "@/lib/cn";
import { Button, type ButtonProps } from "./button";

/** Copies text, falling back to the old selection trick where the clipboard API is blocked (plain HTTP). */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fall through to the legacy path
  }
  try {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.cssText = "position:fixed;top:0;left:0;opacity:0;";
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand("copy");
    area.remove();
    return ok;
  } catch {
    return false;
  }
}

export function CopyButton({
  text,
  children,
  copiedLabel = "Copied",
  toastMessage,
  className,
  ...props
}: Omit<ButtonProps, "onClick"> & { text: string | (() => string); children?: ReactNode; copiedLabel?: string; toastMessage?: string }) {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1800);
    return () => clearTimeout(timer);
  }, [copied]);

  return (
    <Button
      {...props}
      className={cn(className)}
      onClick={async () => {
        const ok = await copyText(typeof text === "function" ? text() : text);
        if (ok) {
          setCopied(true);
          if (toastMessage) toast.success(toastMessage);
        } else {
          toast.error("Couldn't copy. Select the text and copy it by hand.");
        }
      }}
    >
      {copied ? <Check className="size-4 text-emerald-600" /> : <Copy className="size-4" />}
      {children !== undefined && <span>{copied ? copiedLabel : children}</span>}
    </Button>
  );
}
