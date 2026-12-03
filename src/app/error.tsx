"use client";

import { RotateCw, TriangleAlert } from "lucide-react";
import { useEffect } from "react";
import { LogoMark } from "@/components/ui/logo";

/** Shown if a page crashes while rendering. Offers the one thing that usually fixes it. */
export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <main className="grid min-h-dvh place-items-center bg-map p-4">
      <section className="glass w-full max-w-[400px] rounded-[28px] p-8 text-center">
        <LogoMark className="mx-auto size-11" />
        <span className="mx-auto mt-6 grid size-14 place-items-center rounded-full bg-amber-100 text-amber-700">
          <TriangleAlert className="size-6" />
        </span>
        <h1 className="mt-4 text-xl font-semibold tracking-tight text-zinc-900">Something went wrong</h1>
        <p className="mt-2 text-[14px] leading-relaxed text-zinc-600">That wasn&apos;t meant to happen. Nothing you saved has been lost. Try again, and if it keeps happening let us know.</p>
        <button
          type="button"
          onClick={reset}
          className="mt-6 inline-flex h-11 items-center gap-2 rounded-2xl bg-zinc-900 px-5 text-sm font-medium text-white shadow-sm transition-colors hover:bg-zinc-800"
        >
          <RotateCw className="size-4" />
          Try again
        </button>
      </section>
    </main>
  );
}
