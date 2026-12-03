"use client";

import { LockKeyhole, ShieldCheck } from "lucide-react";
import { leaveFor } from "@/lib/client/navigate";
import { SignInForm } from "../account/sign-in";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { BRAND } from "@/lib/brand";
import { api, ApiFailure, errorMessage } from "@/lib/client/api";
import { useHydrated } from "@/lib/client/hooks";
import { cn } from "@/lib/cn";
import type { TradeGate } from "@/lib/types";
import { LogoMark } from "../ui/logo";
import { PinInput } from "../ui/pin-input";
import { Spinner } from "../ui/spinner";

function countdown(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  if (hours > 0) return `${hours}h ${String(minutes).padStart(2, "0")}m`;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

/**
 * The door on a tradesman's link. Knowing the link isn't enough: the PIN is
 * what proves who is sending a price. After five wrong tries the link locks,
 * and this screen counts down until it opens again.
 */
export function PinGate({
  urlKey,
  gate,
  serverNow,
  hasAccount = false,
  next,
}: {
  urlKey: string;
  gate: TradeGate;
  serverNow: number;
  /** They have an account: ask them to sign in first, with the PIN as a way round. */ hasAccount?: boolean;
  /** Where to go once signed in: this link, with the job it was sent about. */ next?: string;
}) {
  const [usePin, setUsePin] = useState(!hasAccount);
  const router = useRouter();
  const hydrated = useHydrated();
  const [pin, setPin] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [attemptsLeft, setAttemptsLeft] = useState(gate.attemptsLeft);
  const [shake, setShake] = useState(0);
  // Measure the lock against the server's clock, not the phone's.
  const [skew] = useState(() => Date.now() - serverNow);
  const [lockedUntil, setLockedUntil] = useState<number | null>(
    gate.lockedUntil,
  );
  const [now, setNow] = useState(() => Date.now());

  const remaining = lockedUntil ? lockedUntil + skew - now : 0;
  const locked = remaining > 0;

  useEffect(() => {
    if (!lockedUntil) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [lockedUntil]);

  const submit = async (code: string) => {
    if (busy || locked) return;
    setBusy(true);
    setError(null);
    try {
      await api(`/api/t/${urlKey}/unlock`, { body: { pin: code } });
      // The server now sends the map instead of this screen.
      router.refresh();
    } catch (err) {
      setBusy(false);
      setPin("");
      setShake((n) => n + 1);
      if (err instanceof ApiFailure && err.code === "locked") {
        setLockedUntil(Number(err.data.lockedUntil));
        setNow(Date.now());
        setError(null);
      } else if (err instanceof ApiFailure && err.code === "wrong_pin") {
        const left = Number(err.data.attemptsLeft);
        setAttemptsLeft(left);
        setError(
          left === 1
            ? "That PIN isn't right. One more try before the link locks."
            : `That PIN isn't right. ${left} tries left.`,
        );
      } else {
        setError(errorMessage(err));
      }
    }
  };

  return (
    <main className="relative grid min-h-dvh place-items-center overflow-hidden bg-map p-4">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 opacity-60"
        style={{
          backgroundImage:
            "radial-gradient(circle at 16% 20%, #c9dcea 0, transparent 34%), radial-gradient(circle at 86% 80%, #dde8d0 0, transparent 36%), radial-gradient(circle at 78% 12%, #fbe7c2 0, transparent 28%)",
        }}
      />
      <section
        className="glass relative w-full max-w-[400px] rounded-[28px] p-7 text-center sm:p-9"
        data-testid="pin-gate"
        data-locked={locked}
        data-ready={hydrated}
      >
        <LogoMark className="mx-auto size-12" />
        <h1 className="mt-5 text-[22px] font-semibold tracking-tight text-zinc-900">
          Hi {gate.firstName}
        </h1>
        <p className="mt-1 text-[14px] leading-relaxed text-zinc-600">
          {gate.businessName ? `${gate.businessName} · ` : ""}
          {BRAND.name}
        </p>

        {!usePin ? (
          <div className="mt-6 text-left" data-testid="gate-account">
            <p className="text-center text-[14px] font-medium text-zinc-800">
              Sign in to your account
            </p>
            <SignInForm
              kind="tradesman"
              className="mt-3"
              onSignedIn={() => leaveFor(next ?? `/t/${urlKey}`)}
            />
            <p className="mt-4 text-center text-[13px] text-zinc-500">
              <button
                type="button"
                onClick={() => setUsePin(true)}
                className="font-medium text-brand-700 underline-offset-2 hover:underline"
                data-testid="gate-use-pin"
              >
                Use your PIN instead
              </button>
            </p>
          </div>
        ) : locked ? (
          <div className="mt-7" role="alert">
            <span className="mx-auto grid size-14 place-items-center rounded-full bg-red-50 text-red-600">
              <LockKeyhole className="size-6" />
            </span>
            <p className="mt-4 text-[15px] font-semibold text-zinc-900">
              This link is locked
            </p>
            <p className="mt-1 text-[13.5px] leading-relaxed text-zinc-600">
              Too many wrong PINs. You can try again in
            </p>
            <p
              className="mt-2 font-mono text-3xl font-semibold tabular-nums tracking-tight text-zinc-900"
              data-testid="lock-countdown"
            >
              {countdown(remaining)}
            </p>
            <p className="mt-4 text-[13px] leading-relaxed text-zinc-500">
              Forgotten it? Ask {BRAND.company} for a new PIN and it unlocks
              straight away.
            </p>
          </div>
        ) : (
          <>
            <p className="mt-6 text-[14px] font-medium text-zinc-800">
              Enter your 4-digit PIN
            </p>
            <div
              key={shake}
              className={cn("mt-3", shake > 0 && "animate-shake")}
            >
              <PinInput
                label="Your 4-digit PIN"
                value={pin}
                onChange={setPin}
                onComplete={(code) => void submit(code)}
                disabled={busy}
                invalid={Boolean(error)}
              />
            </div>
            <div className="mt-4 min-h-10 text-[13.5px]" aria-live="polite">
              {busy ? (
                <span className="inline-flex items-center gap-2 text-zinc-500">
                  <Spinner className="size-4" />
                  Checking…
                </span>
              ) : error ? (
                <span
                  role="alert"
                  className="text-red-600"
                  data-testid="pin-error"
                >
                  {error}
                </span>
              ) : attemptsLeft < 5 ? (
                <span className="text-zinc-500">
                  {attemptsLeft === 1
                    ? "One try left before the link locks."
                    : `${attemptsLeft} tries left.`}
                </span>
              ) : null}
            </div>
          </>
        )}

        {usePin &&
          (hasAccount ? (
            <p className="mt-4 text-[13px] text-zinc-500">
              <button
                type="button"
                onClick={() => setUsePin(false)}
                className="font-medium text-brand-700 underline-offset-2 hover:underline"
                data-testid="gate-signin"
              >
                Sign in with your email instead
              </button>
            </p>
          ) : (
            <p className="mt-4 text-[13px] leading-relaxed text-zinc-500">
              No account yet? Once you&apos;re in, make one from your menu:
              it&apos;s quicker next time, and keeps your invoices and profile
              together.{" "}
              <a
                href="/account"
                className="font-medium text-brand-700 underline-offset-2 hover:underline"
                data-testid="gate-signin"
              >
                Already have one? Sign in
              </a>
            </p>
          ))}

        {usePin && (
          <p className="mt-4 flex items-start gap-2 rounded-2xl bg-zinc-900/[0.04] p-3 text-left text-[12.5px] leading-relaxed text-zinc-600">
            <ShieldCheck className="mt-0.5 size-4 shrink-0 text-emerald-600" />
            <span>
              Your PIN is what stops anyone else sending a price in your name,
              even if they get hold of this link. Don&apos;t share it.
            </span>
          </p>
        )}
      </section>
    </main>
  );
}
