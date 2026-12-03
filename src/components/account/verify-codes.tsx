"use client";

import { CircleCheck, Mail, MessageSquareText, RotateCw } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { BRAND } from "@/lib/brand";
import { api, ApiFailure, errorMessage } from "@/lib/client/api";
import { cn } from "@/lib/cn";
import { formatDateTime } from "@/lib/format";
import type { MeDTO, SignupDTO } from "@/lib/types";
import { PinInput } from "../ui/pin-input";
import { Spinner } from "../ui/spinner";

type Channel = "email" | "sms";

const WORDS: Record<Channel, { title: string; waiting: string; sent: (to: string) => string; byHand: (to: string) => string; field: "emailCode" | "smsCode" }> = {
  email: {
    title: "The code we emailed you",
    waiting: "The code for your email",
    sent: (to) => `Sent to ${to}. It can take a minute, and may be in your junk folder.`,
    byHand: (to) => `${BRAND.company} will email this one to ${to} themselves. It can take a while.`,
    field: "emailCode",
  },
  sms: {
    title: "The code we texted you",
    waiting: "The code for your phone",
    sent: (to) => `Texted to ${to}.`,
    byHand: (to) => `${BRAND.company} will text this one to ${to} themselves. It can take a while.`,
    field: "smsCode",
  },
};

/**
 * The second half of making an account: two six-digit codes, one from the
 * email and one from the phone. Each is checked as soon as its last digit goes
 * in, and the account is made the moment both are right.
 */
export function VerifyCodes({ signup: started, onDone, onStartAgain }: { signup: SignupDTO; onDone: (me: MeDTO) => void; onStartAgain: () => void }) {
  const [signup, setSignup] = useState(started);
  // The server's clock, carried forward from when it last told us the time, so a phone with the wrong time still counts down properly.
  const received = useRef({ server: started.now, local: Date.now() });
  const [now, setNow] = useState(started.now);
  const [codes, setCodes] = useState<Record<Channel, string>>({ email: "", sms: "" });
  const [errors, setErrors] = useState<Partial<Record<Channel, string>>>({});
  const [busy, setBusy] = useState<Channel | null>(null);
  const [sending, setSending] = useState<Channel | null>(null);
  const [over, setOver] = useState<string | null>(null);

  useEffect(() => {
    const timer = setInterval(() => setNow(received.current.server + (Date.now() - received.current.local)), 1000);
    return () => clearInterval(timer);
  }, []);

  const take = (next: SignupDTO) => {
    received.current = { server: next.now, local: Date.now() };
    setNow(next.now);
    setSignup(next);
  };

  const check = async (channel: Channel, code: string) => {
    if (busy) return;
    setBusy(channel);
    setErrors((e) => ({ ...e, [channel]: undefined }));
    try {
      const answer = await api<{ me?: MeDTO; signup?: SignupDTO }>("/api/account/verify", { body: { signupId: signup.id, [WORDS[channel].field]: code } });
      if (answer.me) onDone(answer.me);
      else if (answer.signup) take(answer.signup);
    } catch (error) {
      if (error instanceof ApiFailure && error.code === "wrong_code") {
        const next = error.data.signup as SignupDTO | undefined;
        if (next) take(next);
        setErrors((e) => ({ ...e, [channel]: error.fields[WORDS[channel].field] ?? error.message }));
        setCodes((c) => ({ ...c, [channel]: "" }));
      } else if (error instanceof ApiFailure && error.code === "signup_expired") {
        setOver(error.message);
      } else {
        setErrors((e) => ({ ...e, [channel]: errorMessage(error) }));
        setCodes((c) => ({ ...c, [channel]: "" }));
      }
    } finally {
      setBusy(null);
    }
  };

  const resend = async (channel: Channel) => {
    if (sending) return;
    setSending(channel);
    try {
      const answer = await api<{ signup: SignupDTO }>("/api/account/verify/resend", { body: { signupId: signup.id, channel } });
      take(answer.signup);
      setCodes((c) => ({ ...c, [channel]: "" }));
      setErrors((e) => ({ ...e, [channel]: undefined }));
    } catch (error) {
      if (error instanceof ApiFailure && error.code === "signup_expired") setOver(error.message);
      else setErrors((e) => ({ ...e, [channel]: errorMessage(error) }));
    } finally {
      setSending(null);
    }
  };

  const expired = over ?? (now >= signup.expiresAt ? "That ran out of time. Start again and we'll send new codes." : null);
  if (expired) {
    return (
      <div className="space-y-3.5 text-center" data-testid="verify-expired">
        <p className="rounded-xl bg-amber-50 px-3.5 py-3 text-[13.5px] leading-relaxed text-amber-950 ring-1 ring-inset ring-amber-200">{expired}</p>
        <button type="button" onClick={onStartAgain} className="text-[13.5px] font-medium text-zinc-900 underline underline-offset-2" data-testid="verify-restart">
          Start again
        </button>
      </div>
    );
  }

  const row = (channel: Channel) => {
    const done = channel === "email" ? signup.emailVerified : signup.smsVerified;
    const delivery = channel === "email" ? signup.emailDelivery : signup.smsDelivery;
    const to = channel === "email" ? signup.email : signup.phone;
    const again = signup.resendAt[channel];
    const wait = again === null ? null : Math.max(0, Math.ceil((again - now) / 1000));
    const Icon = channel === "email" ? Mail : MessageSquareText;
    return (
      <div className={cn("rounded-2xl p-4 ring-1 ring-inset transition-colors", done ? "bg-emerald-50 ring-emerald-200" : "bg-white ring-zinc-200")} data-testid={`code-${channel}`} data-done={done}>
        <div className="flex items-start gap-3">
          <span className={cn("grid size-9 shrink-0 place-items-center rounded-xl", done ? "bg-emerald-600 text-white" : "bg-zinc-100 text-zinc-600")}>{done ? <CircleCheck className="size-[18px]" /> : <Icon className="size-[18px]" />}</span>
          <div className="min-w-0 flex-1">
            {/* "The code we texted you" would be untrue of one that hasn't been sent yet. */}
            <p className="text-[14px] font-semibold text-zinc-900">{done ? (channel === "email" ? "Email checked" : "Phone checked") : delivery === "sent" ? WORDS[channel].title : WORDS[channel].waiting}</p>
            <p className="text-[12.5px] leading-relaxed text-zinc-500">{done ? to : delivery === "sent" ? WORDS[channel].sent(to) : WORDS[channel].byHand(to)}</p>
          </div>
        </div>
        <AnimatePresence initial={false}>
          {!done && (
            <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.2 }} className="overflow-hidden">
              <div className="relative pt-3.5">
                <PinInput
                  length={6}
                  size="md"
                  idPrefix={`code-${channel}`}
                  label={channel === "email" ? "The six-digit code from your email" : "The six-digit code from the text"}
                  // Only the text box offers to fill itself in from a message: an emailed code never arrives that way.
                  otp={channel === "sms"}
                  autoFocus={channel === "email"}
                  value={codes[channel]}
                  onChange={(value) => setCodes((c) => ({ ...c, [channel]: value }))}
                  onComplete={(code) => void check(channel, code)}
                  disabled={busy === channel}
                  invalid={Boolean(errors[channel])}
                />
                {busy === channel && <Spinner className="absolute right-0 top-7 size-4 text-zinc-400" />}
              </div>
              <div className="mt-2.5 flex min-h-5 items-start justify-between gap-3 text-[12.5px]">
                <p role="alert" className="text-red-600" data-testid={`code-${channel}-error`}>
                  {errors[channel] ?? ""}
                </p>
                {wait === null ? (
                  <span className="shrink-0 text-zinc-400">No more codes to send</span>
                ) : wait > 0 ? (
                  <span className="shrink-0 tabular-nums text-zinc-400">New code in {wait}s</span>
                ) : (
                  <button type="button" disabled={sending !== null} onClick={() => void resend(channel)} className="inline-flex shrink-0 items-center gap-1 font-medium text-zinc-700 underline-offset-2 hover:text-zinc-900 hover:underline disabled:opacity-50" data-testid={`resend-${channel}`}>
                    <RotateCw className={cn("size-3", sending === channel && "animate-spin")} />
                    Send a new one
                  </button>
                )}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    );
  };

  // A code a person has to send can be hours coming, so nobody is asked to sit and watch this page.
  const waitingOnSomebody = (signup.emailDelivery === "manual" && !signup.emailVerified) || (signup.smsDelivery === "manual" && !signup.smsVerified);
  return (
    <div className="space-y-3" data-testid="verify-step" data-by-hand={waitingOnSomebody}>
      <p className="text-[13.5px] leading-relaxed text-zinc-600">Two codes, one from each, so we know the email and the phone are both yours. Type each in as it arrives.</p>
      {waitingOnSomebody && (
        <p className="rounded-xl bg-amber-50 px-3.5 py-2.5 text-[13px] leading-relaxed text-amber-950 ring-1 ring-inset ring-amber-200" data-testid="verify-come-back">
          You don&apos;t have to wait here. Close this, and when your code arrives open the same link on this device: these boxes will be waiting.
        </p>
      )}
      {row("email")}
      {row("sms")}
      <p className="pt-0.5 text-center text-[12.5px] leading-relaxed text-zinc-500">
        {signup.expiresAt - now > 60 * 60_000 ? `Codes work until ${formatDateTime(signup.expiresAt)}.` : "Codes work for 15 minutes."}{" "}
        <button type="button" onClick={onStartAgain} className="font-medium text-zinc-700 underline underline-offset-2 hover:text-zinc-900" data-testid="verify-restart">
          Use different details
        </button>
      </p>
    </div>
  );
}
