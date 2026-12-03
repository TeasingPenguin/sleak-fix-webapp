"use client";

import { MotionConfig } from "motion/react";
import { useEffect, type ReactNode } from "react";
import { Toaster } from "sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { useCanHover } from "@/lib/client/hooks";

export function Providers({ children }: { children: ReactNode }) {
  // Switches on every `hover:` style in the app (see the note at the top of globals.css).
  const canHover = useCanHover();
  useEffect(() => {
    document.documentElement.classList.toggle("can-hover", canHover);
  }, [canHover]);

  return (
    // Honour the system "reduce motion" setting across every animation.
    <MotionConfig reducedMotion="user">
      <TooltipProvider delayDuration={350} skipDelayDuration={200}>
        {children}
        <Toaster
          position="top-center"
          offset={{ top: 76 }}
          mobileOffset={{ top: 68 }}
          toastOptions={{
            classNames: {
              toast: "!rounded-2xl !border-zinc-900/5 !shadow-pop !font-sans",
              title: "!font-medium",
            },
          }}
        />
      </TooltipProvider>
    </MotionConfig>
  );
}
