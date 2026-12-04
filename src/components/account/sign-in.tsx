"use client";

import { ArrowRight, Smartphone } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { BRAND } from "@/lib/brand";
import { api, ApiFailure, errorMessage } from "@/lib/client/api";
import { cn } from "@/lib/cn";
import { isUkMobile, phoneDigits } from "@/lib/format";
import { CATEGORIES, CATEGORY_IDS, type CategoryId } from "@/lib/categories";
import { customerSignUpSchema, fieldErrors, registerSchema, tradeSignUpSchema } from "@/lib/schemas";
import type { MeDTO, SignupDTO } from "@/lib/types";
import { Button } from "../ui/button";
import { TextField } from "../ui/field";
import { PASSWORD_HINT, PasswordField } from "./forms";
import { VerifyCodes } from "./verify-codes";

type Errors = Record<string, string>;

/**
 * Which sign-up this browser has on the go at an address, kept so that
 * somebody waiting hours for a code can close the page and come back to the
 * boxes. It is only the sign-up's id: no use to anybody without the codes.
 */
const waiting = {
  key: (url: string) => `sf:signup:${url}`,
  read(url: string): string | null {
    try {
      return window.localStorage.getItem(waiting.key(url));
    } catch {
      return null;
    }
  },
  write(url: string, id: string | null): void {
    try {
      if (id) window.localStorage.setItem(waiting.key(url), id);
      else window.localStorage.removeItem(waiting.key(url));
    } catch {
      // A private window, or storage switched off: it just can't be picked up again later.
    }
  },
};

/**
 * Email and password. Used on the sign-in page and inside a tradesman's
 * account panel, where signing in keeps them on the job they were looking at.
 */
export function SignInForm({ onSignedIn, email: initialEmail = "", submitLabel = "Sign in", className, kind }: { onSignedIn: (me: MeDTO) => void; email?: string; submitLabel?: string; className?: string; kind?: MeDTO["kind"] }) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [shake, setShake] = useState(0);
  const [password, setPassword] = useState("");

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    // Read the email from the field itself: a password manager may have filled it in before the page was ready.
    const email = String(new FormData(event.currentTarget).get("email") ?? "").trim();
    const typed = password || String(new FormData(event.currentTarget).get("password") ?? "");
    if (!email || !typed) {
      setError(!email ? "Enter your email" : "Enter your password");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const { me } = await api<{ me: MeDTO }>("/api/account/signin", { body: { email, password: typed, kind } });
      onSignedIn(me);
    } catch (err) {
      setBusy(false);
      setError(errorMessage(err));
      if (err instanceof ApiFailure && err.status === 401) {
        setPassword("");
        setShake((n) => n + 1);
      }
    }
  };

  return (
    <form onSubmit={submit} noValidate className={cn("space-y-3.5", className)} data-testid="signin-form">
      <TextField label="Email" name="email" type="email" inputMode="email" autoComplete="username" autoCapitalize="none" spellCheck={false} defaultValue={initialEmail} />
      <div key={shake} className={cn(shake > 0 && "animate-shake")}>
        <PasswordField label="Password" name="password" autoComplete="current-password" value={password} onChange={setPassword} />
      </div>
      <p role="alert" className={cn("min-h-5 text-[13px] text-red-600", !error && "invisible")} data-testid="signin-error">
        {error ?? "placeholder"}
      </p>
      <Button type="submit" variant="primary" size="lg" loading={busy} className="w-full" data-testid="signin-submit">
        {submitLabel}
        <ArrowRight className="size-4" />
      </Button>
      <p className="text-center text-[12.5px] leading-relaxed text-zinc-500">Forgotten your password? Ask {BRAND.company} for a reset link.</p>
    </form>
  );
}

/**
 * Turning a link into an account. The details are filled in from what is
 * already known, so most people only have to add an email and a password.
 * Sending the form doesn't make the account: it sends a code to the email and
 * another to the phone, and the account is made once both have been typed in.
 *
 * The text goes to the mobile already on file, so that one is shown and can't
 * be changed here: a code that went wherever the form said would prove
 * nothing. A mobile is only asked for when there isn't one, and the server
 * decides that again for itself whatever this form sends.
 */
export function SignUpForm({
  kind,
  url,
  prefill,
  onCreated,
  open = false,
}: {
  kind: "tradesman" | "customer";
  /** From the home page, with no link: the mobile is typed and texted, and a tradesman says what they do and where from. */
  open?: boolean;
  /** Where the account is created: the tradesman's or the customer link's own address. */
  url: string;
  prefill: { name: string; businessName?: string; phone: string; email: string };
  onCreated: (me: MeDTO) => void;
}) {
  const [name, setName] = useState(prefill.name);
  const [businessName, setBusinessName] = useState(prefill.businessName ?? "");
  const onFile = !open && isUkMobile(prefill.phone);
  const [trades, setTrades] = useState<CategoryId[]>([]);
  const [postcode, setPostcode] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState(prefill.email);
  const [password, setPassword] = useState("");
  const [errors, setErrors] = useState<Errors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [signup, setSignup] = useState<SignupDTO | null>(null);
  // One they started earlier on this device, if it is still waiting for its codes.
  const [earlier] = useState<string | null>(() => waiting.read(url));
  const [looking, setLooking] = useState(earlier !== null);

  useEffect(() => {
    if (!earlier) return;
    let left = false;
    api<{ signup: SignupDTO }>(`/api/account/verify?signup=${encodeURIComponent(earlier)}`)
      .then((found) => {
        if (!left) setSignup(found.signup);
      })
      // It ran out, or was finished somewhere else: forget it and show the form.
      .catch(() => waiting.write(url, null))
      .finally(() => {
        if (!left) setLooking(false);
      });
    return () => {
      left = true;
    };
  }, [earlier, url]);

  const clear = (field: string) => setErrors((e) => (field in e ? Object.fromEntries(Object.entries(e).filter(([k]) => k !== field)) : e));

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const typed = onFile ? "" : phone;
    const parsed = open
      ? registerSchema.safeParse(kind === "tradesman" ? { kind, email, password, name, businessName, phone: typed, trades, basePostcode: postcode } : { kind, email, password, name, phone: typed })
      : kind === "tradesman" ? tradeSignUpSchema.safeParse({ email, password, name, businessName, phone: typed }) : customerSignUpSchema.safeParse({ email, password, name, phone: typed });
    // The form lets a mobile be left out, because usually there is one on file. Here there isn't, so it is needed.
    const missing: Errors = !onFile && !isUkMobile(typed) ? { phone: "Enter a UK mobile number we can text a code to" } : {};
    if (!parsed.success || missing.phone) {
      setErrors({ ...(parsed.success ? {} : fieldErrors(parsed.error)), ...missing });
      return;
    }
    setErrors({});
    setFormError(null);
    setBusy(true);
    try {
      const started = await api<{ signup: SignupDTO }>(url, { body: parsed.data });
      waiting.write(url, started.signup.id);
      setSignup(started.signup);
      setBusy(false);
    } catch (error) {
      setBusy(false);
      if (error instanceof ApiFailure && error.code === "email_taken") setErrors({ email: "That email already has an account. Sign in with it instead" });
      else if (error instanceof ApiFailure && Object.keys(error.fields).length > 0) setErrors(error.fields);
      else setFormError(errorMessage(error));
    }
  };

  if (looking) {
    return (
      <div className="space-y-3" aria-hidden="true" data-testid="signup-looking">
        <div className="skeleton h-28 rounded-2xl" />
        <div className="skeleton h-28 rounded-2xl" />
      </div>
    );
  }

  // What was typed is kept underneath, so "use different details" comes back to it as it was.
  if (signup) {
    return (
      <VerifyCodes
        key={signup.id}
        signup={signup}
        onDone={(me) => {
          waiting.write(url, null);
          onCreated(me);
        }}
        onStartAgain={() => {
          waiting.write(url, null);
          setSignup(null);
        }}
      />
    );
  }

  const filled = Boolean(prefill.name || prefill.phone);
  return (
    <form onSubmit={submit} noValidate className="space-y-3.5" data-testid="signup-form">
      {filled && <p className="rounded-xl bg-emerald-50 px-3.5 py-2.5 text-[13px] leading-relaxed text-emerald-900 ring-1 ring-inset ring-emerald-200">We&apos;ve filled in what we already have. Check it&apos;s right.</p>}
      <div className={cn("grid gap-3", (kind === "tradesman" || !onFile) && "sm:grid-cols-2")}>
        <TextField
          label="Your name"
          name="signupName"
          autoComplete="name"
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            clear("name");
          }}
          error={errors.name}
        />
        {kind === "tradesman" && <TextField label="Business name" optional name="signupBusiness" autoComplete="organization" value={businessName} onChange={(e) => setBusinessName(e.target.value)} error={errors.businessName} />}
        {onFile ? (
          <div className={cn("flex flex-col gap-1.5", kind === "tradesman" && "sm:col-span-2")} data-testid="signup-mobile-on-file" data-ends={phoneDigits(prefill.phone).slice(-3)}>
            <span className="text-[13px] font-medium text-zinc-800">Mobile</span>
            <p className="flex h-11 items-center gap-2 rounded-xl bg-zinc-50 px-3.5 tabular-nums text-zinc-700 ring-1 ring-inset ring-zinc-200">
              <Smartphone className="size-4 shrink-0 text-zinc-400" />
              07••• •••{phoneDigits(prefill.phone).slice(-3)}
            </p>
            <p className="text-xs leading-snug text-zinc-500">We&apos;ll text a code to the mobile we have for you. Not your number any more? Ask {BRAND.company} to change it first.</p>
          </div>
        ) : (
          <TextField
            label="Mobile"
            name="signupPhone"
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            value={phone}
            onChange={(e) => {
              setPhone(e.target.value);
              clear("phone");
            }}
            error={errors.phone}
            hint={open ? "We'll text a six-digit code to it" : `We don't have a mobile for you yet. ${BRAND.company} will send a code to this one themselves, which can take a while`}
            className={kind === "customer" ? undefined : "sm:col-span-2"}
          />
        )}
      </div>
      {open && kind === "tradesman" && (
        <>
          <TextField
            label="Postcode you work from"
            name="signupPostcode"
            autoComplete="postal-code"
            value={postcode}
            onChange={(e) => {
              setPostcode(e.target.value);
              clear("basePostcode");
            }}
            error={errors.basePostcode}
            hint="So we can show you jobs nearby"
          />
          <fieldset data-testid="signup-trades">
            <legend className="text-[13px] font-medium text-zinc-800">The work you do</legend>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {CATEGORY_IDS.map((id) => {
                const on = trades.includes(id);
                return (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={on}
                    onClick={() => {
                      setTrades(on ? trades.filter((t) => t !== id) : [...trades, id]);
                      clear("trades");
                    }}
                    className={cn("h-8 rounded-full px-3 text-[12.5px] font-medium ring-1 ring-inset", on ? "bg-zinc-900 text-white ring-zinc-900" : "bg-white text-zinc-700 ring-zinc-200 hover:bg-zinc-50")}
                    data-testid={`signup-trade-${id}`}
                  >
                    {CATEGORIES[id].label}
                  </button>
                );
              })}
            </div>
            {errors.trades && <p className="mt-1 text-xs text-red-600">{errors.trades}</p>}
          </fieldset>
        </>
      )}
      <TextField
        label="Email"
        name="signupEmail"
        type="email"
        inputMode="email"
        autoComplete="username"
        autoCapitalize="none"
        spellCheck={false}
        value={email}
        onChange={(e) => {
          setEmail(e.target.value);
          clear("email");
        }}
        error={errors.email}
        hint="This is what you'll sign in with. We'll email a code to it"
      />
      <PasswordField
        label="Choose a password"
        name="signupPassword"
        autoComplete="new-password"
        value={password}
        onChange={(value) => {
          setPassword(value);
          clear("password");
        }}
        error={errors.password}
        hint={PASSWORD_HINT}
      />
      {formError && (
        <p role="alert" className="rounded-xl bg-red-50 px-3.5 py-2.5 text-[13px] text-red-700 ring-1 ring-inset ring-red-200">
          {formError}
        </p>
      )}
      <Button type="submit" variant="brand" size="lg" loading={busy} className="w-full" data-testid="signup-submit">
        Send my codes
      </Button>
    </form>
  );
}
