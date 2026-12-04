"use client";

import { CalendarX2, Check, HardHat, House, LogOut, Map as MapIcon, PowerOff } from "lucide-react";
import { useState, type FormEvent, type ReactNode } from "react";
import { BRAND } from "@/lib/brand";
import { api, errorMessage } from "@/lib/client/api";
import { leaveFor } from "@/lib/client/navigate";
import { useHydrated } from "@/lib/client/hooks";
import { cn } from "@/lib/cn";
import { TRADE_PAY } from "@/lib/terms";
import { fieldErrors, resetSchema } from "@/lib/schemas";
import type { MeDTO } from "@/lib/types";
import { Button } from "../ui/button";
import { LogoMark } from "../ui/logo";
import { PASSWORD_HINT, PasswordField } from "./forms";
import { SignInForm, SignUpForm } from "./sign-in";

/** The quiet backdrop every door in the app shares: a nod to the map behind it. */
function Door({ children, testId }: { children: ReactNode; testId: string }) {
  const hydrated = useHydrated();
  return (
    <main className="relative grid min-h-dvh place-items-center overflow-hidden bg-map p-4">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 opacity-60"
        style={{
          backgroundImage:
            "radial-gradient(circle at 18% 22%, #c9dcea 0, transparent 34%), radial-gradient(circle at 84% 78%, #dde8d0 0, transparent 36%), radial-gradient(circle at 76% 14%, #fbe7c2 0, transparent 28%)",
        }}
      />
      <section className="glass relative w-full max-w-[400px] rounded-[28px] !bg-white/90 p-7 sm:p-8" data-testid={testId} data-ready={hydrated}>
        {children}
      </section>
    </main>
  );
}

function Heading({ title, subtitle }: { title: string; subtitle: string }) {
  return (
    <div className="mb-6 flex items-center gap-3">
      <LogoMark className="size-11" />
      <div className="min-w-0">
        <h1 className="text-xl font-semibold tracking-tight text-zinc-900">{title}</h1>
        <p className="truncate text-[13px] text-zinc-500">{subtitle}</p>
      </div>
    </div>
  );
}

const REASONS = {
  tradesman: [
    "Get paid for every job you finish, whether or not the customer has paid.",
    `Paid on time, every time: within ${TRADE_PAY.withinDays} days, usually ${TRADE_PAY.aim}.`,
    "We find the jobs and the customers, so you don't chase leads.",
    "Terms, paperwork and invoices are done for you.",
    "Every job in one place on a map, with photos, videos and a clear scope.",
  ],
  customer: [
    "If something goes wrong, we sort it out with you.",
    "We check out the tradesmen, so you don't have to.",
    "See what we've checked: reviews from Google, Facebook, Yell and past customers, company checks, public liability insurance and ID.",
    "What's included is written down and agreed by both sides before work starts.",
    "Nothing to pay until the work is finished, with before and after photos.",
    `Your contract is with ${BRAND.company}, with all your rights under the law. Stay protected.`,
  ],
} as const;

type Mode = "signin" | "register";

/** One side of the door: why it's worth it, and the buttons that open its sign-in or its sign-up. */
function Side({ kind, mode, onMode }: { kind: "tradesman" | "customer"; mode: Mode | null; onMode: (mode: Mode | null) => void }) {
  const tradesman = kind === "tradesman";
  return (
    <div className="flex flex-col rounded-3xl bg-white/70 p-5 ring-1 ring-inset ring-zinc-200/80" data-testid={`door-${kind}`}>
      <div className="flex items-center gap-2">
        <span className={cn("grid size-9 place-items-center rounded-full", tradesman ? "bg-amber-100 text-amber-700" : "bg-sky-100 text-sky-700")}>
          {tradesman ? <HardHat className="size-[18px]" /> : <House className="size-[18px]" />}
        </span>
        <h2 className="text-[15px] font-semibold text-zinc-900">Reasons why, for {tradesman ? "tradesmen" : "customers"}</h2>
      </div>
      <ul className="mt-3 flex-1 space-y-2">
        {REASONS[kind].map((reason) => (
          <li key={reason} className="flex gap-2 text-[13px] leading-snug text-zinc-700">
            <Check className={cn("mt-0.5 size-4 shrink-0", tradesman ? "text-amber-600" : "text-sky-600")} />
            {reason}
          </li>
        ))}
      </ul>
      {mode === "signin" && (
        <div className="mt-4">
          {/* A full page load, not a soft one: the next page is a different app, and must be rendered knowing who this is. */}
          <SignInForm kind={kind} onSignedIn={(me) => leaveFor(me.home)} />
        </div>
      )}
      {mode === "register" && (
        <div className="mt-4" data-testid={`door-register-${kind}`}>
          <p className="mb-3 text-[13px] leading-relaxed text-zinc-600">
            {tradesman
              ? "We'll email you a code and text another to your mobile. Once you're in, add at least two of these to see jobs: photo ID, a profile picture, your public liability certificate, or your Google, Facebook or Yell page."
              : "We'll email you a code and text another to your mobile, so we know you're real."}
          </p>
          <SignUpForm kind={kind} open url={`/api/account/register?as=${kind}`} prefill={{ name: "", phone: "", email: "" }} onCreated={(me) => leaveFor(me.home)} />
        </div>
      )}
      {mode === null ? (
        <div className="mt-4 grid gap-2">
          <Button variant="primary" size="lg" className="w-full" onClick={() => onMode("signin")} data-testid={`door-open-${kind}`}>
            Login as a {kind}
          </Button>
          <Button variant="secondary" size="lg" className="w-full" onClick={() => onMode("register")} data-testid={`door-join-${kind}`}>
            Register as a {kind}
          </Button>
        </div>
      ) : (
        <button type="button" className="mt-3 text-center text-[13px] font-medium text-zinc-600 underline-offset-2 hover:underline" onClick={() => onMode(mode === "signin" ? "register" : "signin")} data-testid={`door-switch-${kind}`}>
          {mode === "signin" ? "No account yet? Register" : "Already registered? Log in"}
        </button>
      )}
    </div>
  );
}

/** Where a tradesman or a customer signs in to their account. Somebody can be both, so each side signs in to its own. */
export function AccountDoor() {
  const hydrated = useHydrated();
  const [open, setOpen] = useState<{ kind: "tradesman" | "customer"; mode: Mode } | null>(null);
  return (
    <main className="relative min-h-dvh overflow-x-hidden bg-map px-4 py-8">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 opacity-60"
        style={{
          backgroundImage:
            "radial-gradient(circle at 18% 22%, #c9dcea 0, transparent 34%), radial-gradient(circle at 84% 78%, #dde8d0 0, transparent 36%), radial-gradient(circle at 76% 14%, #fbe7c2 0, transparent 28%)",
        }}
      />
      <section className="glass relative mx-auto w-full max-w-[860px] rounded-[28px] !bg-white/90 p-5 sm:p-8" data-testid="account-door" data-ready={hydrated}>
        <Heading title={BRAND.name} subtitle="Sign in to your account" />
        <div className="grid gap-4 md:grid-cols-2">
          {(["tradesman", "customer"] as const).map((kind) => (
            <Side key={kind} kind={kind} mode={open?.kind === kind ? open.mode : null} onMode={(mode) => setOpen(mode ? { kind, mode } : null)} />
          ))}
        </div>
        <a href="/map" className="mt-4 flex h-14 w-full items-center justify-center gap-2 rounded-2xl bg-brand-500 text-[16px] font-semibold text-brand-950 shadow-sm hover:bg-brand-400" data-testid="door-public-map">
          <MapIcon className="size-5" />
          See the public map
        </a>
        <p className="-mt-0 pt-1.5 text-center text-[12.5px] text-zinc-500">No account needed. Have a look at the jobs going near you.</p>
        <p className="mt-5 rounded-2xl bg-zinc-900/[0.04] p-3 text-[12.5px] leading-relaxed text-zinc-600">
          Been sent a link by {BRAND.company}? It still works without an account. You can have a tradesman&apos;s account and a customer&apos;s with the same email.
        </p>
        <p className="mt-4 text-center text-xs text-zinc-500">
          <a href="/admin" className="underline-offset-2 hover:text-zinc-800 hover:underline">
            Admin sign in
          </a>
        </p>
      </section>
    </main>
  );
}

/** Choosing a new password from a reset link. */
export function ResetDoor({ token, name, email }: { token: string; name: string; email: string }) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const parsed = resetSchema.safeParse({ token, password });
    if (!parsed.success) {
      setError(fieldErrors(parsed.error).password ?? "This link isn't valid.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const { me } = await api<{ me: MeDTO }>("/api/account/reset", { body: parsed.data });
      leaveFor(me.home);
    } catch (err) {
      setBusy(false);
      setError(errorMessage(err));
    }
  };

  return (
    <Door testId="reset-door">
      <Heading title={name ? `Hi ${name}` : "Choose a new password"} subtitle={email} />
      <form onSubmit={submit} noValidate className="space-y-3.5">
        <p className="text-[13.5px] leading-relaxed text-zinc-600">Choose a new password. You&apos;ll be signed in straight away, and signed out everywhere else.</p>
        {/* Lets a password manager file the new password under the right account. */}
        <input type="email" name="username" autoComplete="username" value={email} readOnly hidden />
        <PasswordField label="New password" name="newPassword" autoComplete="new-password" value={password} onChange={setPassword} error={error ?? undefined} hint={PASSWORD_HINT} />
        <Button type="submit" variant="primary" size="lg" loading={busy} className="w-full" data-testid="reset-submit">
          Save and sign in
        </Button>
      </form>
    </Door>
  );
}

/** A reset link that has been used, has run out, or was never real. */
export function ResetDead() {
  return (
    <Door testId="reset-dead">
      <div className="text-center">
        <LogoMark className="mx-auto size-11" />
        <span className="mx-auto mt-6 grid size-14 place-items-center rounded-full bg-zinc-900/5 text-zinc-500">
          <CalendarX2 className="size-6" />
        </span>
        <h1 className="mt-4 text-xl font-semibold tracking-tight text-zinc-900">This link can&apos;t be used</h1>
        <p className="mt-2 text-[14px] leading-relaxed text-zinc-600">A reset link works once, for a day. Ask {BRAND.company} for a new one, or sign in if you&apos;ve already chosen a password.</p>
        <Button asChild variant="primary" size="lg" className="mt-6 w-full">
          <a href="/account">Go to sign in</a>
        </Button>
      </div>
    </Door>
  );
}

/** A tradesman who is signed in, but whose access the admin has switched off. */
export function AccessOff({ name }: { name: string }) {
  const signOut = async () => {
    await api("/api/account/signout", { method: "POST", body: {} }).catch(() => undefined);
    leaveFor("/account");
  };
  return (
    <Door testId="access-off">
      <div className="text-center">
        <LogoMark className="mx-auto size-11" />
        <span className="mx-auto mt-6 grid size-14 place-items-center rounded-full bg-zinc-900/5 text-zinc-500">
          <PowerOff className="size-6" />
        </span>
        <h1 className="mt-4 text-xl font-semibold tracking-tight text-zinc-900">Your access is switched off</h1>
        <p className="mt-2 text-[14px] leading-relaxed text-zinc-600">
          {name ? `${name}, your` : "Your"} link to the jobs isn&apos;t active at the moment. Get in touch with {BRAND.company} if that&apos;s a surprise.
        </p>
        <Button variant="secondary" size="lg" className="mt-6 w-full" onClick={() => void signOut()}>
          <LogOut className="size-4" />
          Sign out
        </Button>
      </div>
    </Door>
  );
}
