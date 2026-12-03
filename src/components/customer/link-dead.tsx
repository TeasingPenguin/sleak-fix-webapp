import { CalendarX2, Unlink } from "lucide-react";
import { BRAND } from "@/lib/brand";
import { formatDay } from "@/lib/format";
import { LogoMark } from "../ui/logo";
import { ContactButtons } from "./tracker-panel";

/** What a customer sees when their link has run out or been switched off. */
export function LinkDead({ status, expiresAt }: { status: "expired" | "revoked"; expiresAt?: number }) {
  const expired = status === "expired";
  return (
    <main className="grid min-h-dvh place-items-center bg-map p-4" data-testid="link-dead" data-status={status}>
      <section className="glass w-full max-w-[400px] rounded-[28px] p-8 text-center">
        <LogoMark className="mx-auto size-11" />
        <span className="mx-auto mt-6 grid size-14 place-items-center rounded-full bg-zinc-900/5 text-zinc-500">{expired ? <CalendarX2 className="size-6" /> : <Unlink className="size-6" />}</span>
        <h1 className="mt-4 text-xl font-semibold tracking-tight text-zinc-900">{expired ? "This link has expired" : "This link is no longer active"}</h1>
        <p className="mt-2 text-[14px] leading-relaxed text-zinc-600">
          {expired
            ? `It stopped working on ${expiresAt ? formatDay(expiresAt) : "its expiry date"}. Nothing you typed has been lost: ask ${BRAND.company} to switch it back on and you can carry on where you left off.`
            : `Ask ${BRAND.company} to send you a new one.`}
        </p>
        <ContactButtons className="mt-6 text-left" />
      </section>
    </main>
  );
}
