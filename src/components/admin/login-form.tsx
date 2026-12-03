"use client";

import { ArrowRight, LockKeyhole } from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef, useState, type FormEvent } from "react";
import { BRAND } from "@/lib/brand";
import { api, ApiFailure, errorMessage } from "@/lib/client/api";
import { useHydrated } from "@/lib/client/hooks";
import { cn } from "@/lib/cn";
import { Button } from "../ui/button";
import { LogoMark } from "../ui/logo";

export function LoginForm({ configured }: { configured: boolean }) {
  const router = useRouter();
  const hydrated = useHydrated();
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [shake, setShake] = useState(0);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    // Read from the field rather than from state: a password manager can fill it in before
    // the page's script has loaded, and that must still count.
    const passcode = String(new FormData(event.currentTarget).get("passcode") ?? "").trim();
    if (busy) return;
    if (!passcode) {
      setError("Enter the passcode");
      input.current?.focus();
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api("/api/admin/login", { body: { passcode } });
      router.replace("/admin");
      router.refresh();
    } catch (err) {
      setBusy(false);
      setError(errorMessage(err));
      if (err instanceof ApiFailure && err.status === 401) {
        if (input.current) input.current.value = "";
        setShake((n) => n + 1);
        input.current?.focus();
      }
    }
  };

  return (
    <main className="relative grid min-h-dvh place-items-center overflow-hidden bg-map p-4">
      {/* A quiet nod to the map behind the door. */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 opacity-60"
        style={{
          backgroundImage:
            "radial-gradient(circle at 18% 22%, #c9dcea 0, transparent 34%), radial-gradient(circle at 84% 78%, #dde8d0 0, transparent 36%), radial-gradient(circle at 76% 14%, #fbe7c2 0, transparent 28%)",
        }}
      />
      <form onSubmit={submit} className="glass relative w-full max-w-[380px] rounded-[28px] !bg-white/90 p-7 sm:p-8" noValidate data-testid="login-form" data-ready={hydrated}>
        <div className="flex items-center gap-3">
          <LogoMark className="size-11" />
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-zinc-900">{BRAND.name}</h1>
            <p className="text-[13px] text-zinc-500">Admin sign in</p>
          </div>
        </div>

        {configured ? (
          <>
            <label htmlFor="passcode" className="mt-7 block text-[13px] font-medium text-zinc-800">
              Passcode
            </label>
            {/* Re-keying the wrapper replays the shake; the input inside keeps its identity through the ref. */}
            <div key={shake} className={cn("relative mt-1.5", shake > 0 && "animate-shake")}>
              <LockKeyhole className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-zinc-400" />
              <input
                ref={input}
                id="passcode"
                name="passcode"
                type="password"
                inputMode="numeric"
                autoComplete="current-password"
                autoFocus
                onChange={() => error && setError(null)}
                aria-invalid={Boolean(error)}
                aria-describedby={error ? "passcode-error" : undefined}
                className="h-12 w-full rounded-2xl bg-white pl-10 pr-4 text-[17px] tracking-[0.2em] text-zinc-900 shadow-sm ring-1 ring-inset ring-zinc-200 transition-shadow placeholder:tracking-normal placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-brand-500 aria-[invalid=true]:ring-red-400"
                placeholder="Enter passcode"
              />
            </div>
            <p id="passcode-error" role="alert" className={cn("mt-2 min-h-5 text-[13px] text-red-600", !error && "invisible")}>
              {error ?? "placeholder"}
            </p>
            <Button type="submit" variant="primary" size="lg" loading={busy} className="mt-2 w-full">
              Open the map
              <ArrowRight className="size-4" />
            </Button>
            <p className="mt-5 text-center text-xs leading-relaxed text-zinc-500">
              Tradesmen and customers don&apos;t sign in here.
              <br />
              They use the personal link you send them, or{" "}
              <a href="/account" className="font-medium text-brand-700 underline-offset-2 hover:underline">
                their account
              </a>
              .
            </p>
          </>
        ) : (
          <div className="mt-6 rounded-2xl bg-amber-50 p-4 text-[13.5px] leading-relaxed text-amber-900 ring-1 ring-inset ring-amber-200">
            <p className="font-semibold">No passcode has been set</p>
            <p className="mt-1">
              Add <code className="rounded bg-amber-100 px-1 py-0.5 font-mono text-xs">ADMIN_PASSCODE</code> to <code className="rounded bg-amber-100 px-1 py-0.5 font-mono text-xs">.env.local</code> and restart the app.
              Until then nobody can sign in.
            </p>
          </div>
        )}
      </form>
    </main>
  );
}
