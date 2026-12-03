import { Unlink } from "lucide-react";
import { BRAND } from "@/lib/brand";
import { LogoMark } from "@/components/ui/logo";

export default function NotFound() {
  return (
    <main className="grid min-h-dvh place-items-center bg-map p-4">
      <section className="glass w-full max-w-[400px] rounded-[28px] p-8 text-center">
        <LogoMark className="mx-auto size-11" />
        <span className="mx-auto mt-6 grid size-14 place-items-center rounded-full bg-zinc-900/5 text-zinc-500">
          <Unlink className="size-6" />
        </span>
        <h1 className="mt-4 text-xl font-semibold tracking-tight text-zinc-900">This link isn&apos;t valid</h1>
        <p className="mt-2 text-[14px] leading-relaxed text-zinc-600">
          It may have been mistyped, replaced or switched off. Ask {BRAND.company} to send you a fresh one.
        </p>
      </section>
    </main>
  );
}
