"use client";

import { CircleAlert, CircleCheckBig, Undo2 } from "lucide-react";
import { useEffect, useState } from "react";
import { LogoMark } from "@/components/ui/logo";
import { Spinner } from "@/components/ui/spinner";
import { BRAND } from "@/lib/brand";
import { api } from "@/lib/client/api";
import { useHydrated } from "@/lib/client/hooks";
import { formatPence } from "@/lib/format";
import type { PaidState } from "@/lib/types";
import { returnKey } from "./agree";

/** How long to keep asking after they come back, while the payment service finishes its side. */
const TRIES = 20;
const GAP_MS = 2000;

/** A path on this site and nothing else: `/c/…` or `/account`. Whatever was stored, nobody is sent anywhere else. */
const safePath = (path: string | null): string | null => (path && /^\/(c\/[A-Za-z0-9]{16,64}|account)$/.test(path) ? path : null);

/** The way back to their job, which their own device remembered before they left to pay. */
function remembered(paymentId: string): string | null {
  try {
    return safePath(window.localStorage.getItem(returnKey(paymentId)));
  } catch {
    // Nothing remembered: they are told to open their link again.
    return null;
  }
}

/** `?back=1` is where the payment page sends somebody who pressed its back arrow without paying. */
const leftWithoutPaying = (): boolean => new URLSearchParams(window.location.search).get("back") === "1";

/**
 * The page a customer comes back to from paying by card. Arriving here proves
 * nothing: it asks the server, which asks the payment service, and shows what
 * it is told. Then it offers the way back to their job, which their own
 * device remembered before they left.
 */
export function PaidReturn({ paymentId }: { paymentId: string }) {
  const [state, setState] = useState<PaidState | "checking" | "unknown">("checking");
  const hydrated = useHydrated();
  const back = hydrated ? remembered(paymentId) : null;
  const cameBack = hydrated && leftWithoutPaying();

  useEffect(() => {
    let stopped = false;
    let tries = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const gaveUp = leftWithoutPaying();

    const ask = async () => {
      tries += 1;
      try {
        const found = await api<PaidState>(`/api/pay/${paymentId}`);
        if (stopped) return;
        setState(found);
        // Still open: it can take the payment service a moment to say so. Somebody who backed out is told at once.
        if (found.status === "open" && !gaveUp && tries < TRIES) timer = setTimeout(() => void ask(), GAP_MS);
      } catch {
        if (stopped) return;
        if (tries < 3) timer = setTimeout(() => void ask(), GAP_MS);
        else setState("unknown");
      }
    };
    void ask();
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    };
  }, [paymentId]);

  const paid = typeof state === "object" && state.status === "paid";
  const waiting = state === "checking" || (typeof state === "object" && state.status === "open" && !cameBack);
  return (
    <main className="grid min-h-dvh place-items-center bg-map p-4" data-testid="paid-page" data-state={typeof state === "object" ? state.status : state}>
      <section className="glass w-full max-w-[420px] rounded-[28px] p-8 text-center">
        <LogoMark className="mx-auto size-11" />
        {waiting ? (
          <>
            <Spinner className="mx-auto mt-7 size-7 text-zinc-500" />
            <h1 className="mt-4 text-xl font-semibold tracking-tight text-zinc-900">Checking your payment</h1>
            <p className="mt-2 text-[14px] leading-relaxed text-zinc-600">This only takes a moment. Please keep this page open.</p>
          </>
        ) : paid ? (
          <>
            <span className="mx-auto mt-6 grid size-14 place-items-center rounded-full bg-emerald-100 text-emerald-700">
              <CircleCheckBig className="size-7" />
            </span>
            <h1 className="mt-4 text-xl font-semibold tracking-tight text-zinc-900">Payment received</h1>
            <p className="mt-2 text-[14px] leading-relaxed text-zinc-600" data-testid="paid-amount">
              Thank you. {typeof state === "object" ? `${formatPence(state.amountPence)} has been paid to ${BRAND.company}.` : ""}
            </p>
          </>
        ) : (
          <>
            <span className="mx-auto mt-6 grid size-14 place-items-center rounded-full bg-zinc-900/5 text-zinc-500">{state === "unknown" ? <CircleAlert className="size-6" /> : <Undo2 className="size-6" />}</span>
            <h1 className="mt-4 text-xl font-semibold tracking-tight text-zinc-900">{state === "unknown" ? "We couldn't check that payment" : "No payment was taken"}</h1>
            <p className="mt-2 text-[14px] leading-relaxed text-zinc-600">
              {state === "unknown" ? `Go back to your job: it will say whether it has been paid. If it hasn't and you were charged, get in touch with ${BRAND.name}.` : "You left before paying, or the payment page ran out of time. Nothing has been charged. You can try again from your job."}
            </p>
          </>
        )}
        {!waiting &&
          (back ? (
            <a href={back} className="mt-6 inline-flex h-11 w-full items-center justify-center rounded-2xl bg-zinc-900 px-5 text-[15px] font-medium text-white shadow-sm hover:bg-zinc-800" data-testid="paid-back">
              Back to your job
            </a>
          ) : (
            <p className="mt-6 rounded-2xl bg-zinc-900/5 px-4 py-3 text-[13px] leading-relaxed text-zinc-600" data-testid="paid-no-back">
              You can close this page. Open the link {BRAND.name} sent you to see your job.
            </p>
          ))}
      </section>
    </main>
  );
}
