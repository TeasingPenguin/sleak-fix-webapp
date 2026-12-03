"use client";

import { Eye, EyeOff } from "lucide-react";
import { useState, type FormEvent, type ReactNode } from "react";
import { toast } from "sonner";
import { api, ApiFailure, errorMessage } from "@/lib/client/api";
import { normaliseSortCode } from "@/lib/money";
import { bankSchema, fieldErrors, PASSWORD_MIN, passwordChangeSchema, tradeProfileSchema } from "@/lib/schemas";
import type { TradeAccountView, TradeProfileDTO } from "@/lib/types";
import { Button } from "../ui/button";
import { TextArea, TextField } from "../ui/field";

/**
 * The forms behind an account, shared by the tradesman filling them in for
 * themselves and the admin filling them in on a tradesman's behalf. Each one
 * checks what was typed with the same rules the server uses, shows what's
 * wrong next to the field, and hands back the saved result.
 */

type Errors = Record<string, string>;

/** Runs a save, putting field errors next to their fields and anything else in a toast. */
async function attempt<T>(save: () => Promise<T>, setErrors: (errors: Errors) => void): Promise<T | null> {
  try {
    return await save();
  } catch (error) {
    if (error instanceof ApiFailure && Object.keys(error.fields).length > 0) setErrors(error.fields);
    else toast.error(errorMessage(error));
    return null;
  }
}

/** A password box with a button to show what's being typed, which matters on a phone. */
export function PasswordField({ label, name, value, onChange, error, hint, autoComplete }: { label: string; name: string; value: string; onChange: (value: string) => void; error?: string; hint?: ReactNode; autoComplete: "current-password" | "new-password" }) {
  const [shown, setShown] = useState(false);
  return (
    <TextField
      label={label}
      name={name}
      type={shown ? "text" : "password"}
      autoComplete={autoComplete}
      autoCapitalize="none"
      spellCheck={false}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      error={error}
      hint={hint}
      suffix={
        <button type="button" aria-label={shown ? "Hide the password" : "Show the password"} aria-pressed={shown} onClick={() => setShown((v) => !v)} className="grid size-8 place-items-center rounded-lg text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900">
          {shown ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
        </button>
      }
    />
  );
}

export const PASSWORD_HINT = `At least ${PASSWORD_MIN} characters. Three words together works well.`;

/* ----------------------------------- bank details ----------------------------------- */

/** Adds the dashes to a sort code as it is typed: `404784` becomes `40-47-84`. */
function typeSortCode(input: string): string {
  const digits = input.replace(/\D/g, "").slice(0, 6);
  return digits.replace(/(\d{2})(?=\d)/g, "$1-");
}

export function BankForm({
  base,
  viewer,
  replacing,
  onSaved,
  onCancel,
}: {
  /** The tradesman's API prefix, `/api/t/<key>`. */
  base: string;
  viewer: "tradesman" | "admin";
  /** True when there are details on file already and these would take their place. */
  replacing: boolean;
  onSaved: (view: TradeAccountView) => void;
  onCancel?: () => void;
}) {
  const [accountName, setAccountName] = useState("");
  const [sortCode, setSortCode] = useState("");
  const [accountNumber, setAccountNumber] = useState("");
  const [errors, setErrors] = useState<Errors>({});
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const parsed = bankSchema.safeParse({ accountName, sortCode, accountNumber });
    if (!parsed.success) {
      setErrors(fieldErrors(parsed.error));
      return;
    }
    setErrors({});
    setBusy(true);
    const saved = await attempt(() => api<TradeAccountView>(`${base}/account/bank`, { method: "PUT", body: parsed.data }), setErrors);
    setBusy(false);
    if (saved) {
      toast.success(viewer === "admin" ? "Bank details saved" : "Bank details saved. We'll confirm them with you before we pay.");
      onSaved(saved);
    }
  };

  return (
    <form onSubmit={submit} noValidate className="space-y-3.5" data-testid="bank-form">
      <TextField label="Name on the account" name="bankName" autoComplete="off" maxLength={70} value={accountName} onChange={(e) => setAccountName(e.target.value)} error={errors.accountName} hint="Exactly as the bank has it" />
      <div className="grid grid-cols-2 gap-3">
        <TextField label="Sort code" name="bankSort" inputMode="numeric" autoComplete="off" placeholder="00-00-00" maxLength={8} value={sortCode} onChange={(e) => setSortCode(typeSortCode(e.target.value))} error={errors.sortCode} />
        <TextField
          label="Account number"
          name="bankNumber"
          inputMode="numeric"
          autoComplete="off"
          placeholder="8 digits"
          maxLength={8}
          value={accountNumber}
          onChange={(e) => setAccountNumber(e.target.value.replace(/\D/g, "").slice(0, 8))}
          error={errors.accountNumber}
        />
      </div>
      {normaliseSortCode(sortCode) && accountNumber.length >= 6 && accountNumber.length < 8 && !errors.accountNumber && (
        <p className="text-xs leading-relaxed text-zinc-500">Shorter than 8 digits? That&apos;s fine for some older accounts. It&apos;s saved with zeros in front.</p>
      )}
      <p className="text-[12.5px] leading-relaxed text-zinc-500">
        {viewer === "admin"
          ? "Details you type in yourself are taken as checked. Only you can see them in full."
          : replacing
            ? "These replace the details we have. For your safety we'll ring to confirm the change before the next payment."
            : "Kept encrypted, and only shown in full to us when we pay you. We'll confirm them with you before the first payment."}
      </p>
      <div className="flex justify-end gap-2">
        {onCancel && (
          <Button variant="ghost" onClick={onCancel} disabled={busy}>
            Cancel
          </Button>
        )}
        <Button type="submit" variant="primary" loading={busy} data-testid="save-bank">
          Save bank details
        </Button>
      </div>
    </form>
  );
}

/* ---------------------------------- saved details ---------------------------------- */

export function ProfileForm({ base, viewer, profile, onSaved }: { base: string; viewer: "tradesman" | "admin"; profile: TradeProfileDTO; onSaved: (view: TradeAccountView) => void }) {
  const [values, setValues] = useState(profile);
  const [errors, setErrors] = useState<Errors>({});
  const [busy, setBusy] = useState(false);
  const set = (change: Partial<TradeProfileDTO>) => {
    setValues((v) => ({ ...v, ...change }));
    setErrors((e) => {
      const next = { ...e };
      for (const key of Object.keys(change)) delete next[key];
      return next;
    });
  };
  const dirty = (Object.keys(values) as (keyof TradeProfileDTO)[]).some((key) => values[key] !== profile[key]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const parsed = tradeProfileSchema.safeParse({
      name: values.name,
      businessName: values.businessName,
      phone: values.phone,
      email: values.email,
      address: values.address,
      vatNumber: values.vatNumber,
      utr: values.utr,
      basePostcode: values.basePostcode,
    });
    if (!parsed.success) {
      setErrors(fieldErrors(parsed.error));
      return;
    }
    setErrors({});
    setBusy(true);
    const saved = await attempt(() => api<TradeAccountView>(`${base}/account/profile`, { method: "PUT", body: parsed.data }), setErrors);
    setBusy(false);
    if (saved) {
      setValues(saved.profile);
      toast.success("Details saved");
      onSaved(saved);
    }
  };

  const you = viewer === "tradesman";
  return (
    <form onSubmit={submit} noValidate className="space-y-3.5" data-testid="profile-form">
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField label={you ? "Your name" : "Their name"} name="profileName" autoComplete={you ? "name" : "off"} value={values.name} onChange={(e) => set({ name: e.target.value })} error={errors.name} />
        <TextField label="Business name" optional name="profileBusiness" autoComplete={you ? "organization" : "off"} value={values.businessName} onChange={(e) => set({ businessName: e.target.value })} error={errors.businessName} />
        <TextField label="Mobile" optional name="profilePhone" type="tel" inputMode="tel" autoComplete={you ? "tel" : "off"} value={values.phone} onChange={(e) => set({ phone: e.target.value })} error={errors.phone} />
        <TextField label="Email" optional name="profileEmail" type="email" inputMode="email" autoComplete={you ? "email" : "off"} value={values.email} onChange={(e) => set({ email: e.target.value })} error={errors.email} hint={you ? "Where we send remittances" : undefined} />
      </div>
      <TextArea label="Business address" optional name="profileAddress" rows={2} maxLength={300} autoComplete={you ? "street-address" : "off"} value={values.address} onChange={(e) => set({ address: e.target.value })} error={errors.address} hint={you ? "Goes on your invoices" : "Goes on their invoices"} />
      <div className="grid gap-3 sm:grid-cols-3">
        <TextField label="Based at" optional name="profilePostcode" autoComplete="off" placeholder="Postcode" value={values.basePostcode} onChange={(e) => set({ basePostcode: e.target.value.toUpperCase() })} error={errors.basePostcode} hint={values.baseLabel && values.basePostcode === profile.basePostcode ? values.baseLabel : "Shows how far each job is"} />
        <TextField label="VAT number" optional name="profileVat" autoComplete="off" placeholder="GB123456789" value={values.vatNumber} onChange={(e) => set({ vatNumber: e.target.value })} error={errors.vatNumber} />
        <TextField label="UTR" optional name="profileUtr" inputMode="numeric" autoComplete="off" placeholder="10 digits" value={values.utr} onChange={(e) => set({ utr: e.target.value })} error={errors.utr} hint="For CIS" />
      </div>
      <div className="flex justify-end">
        <Button type="submit" variant="primary" loading={busy} disabled={!dirty} data-testid="save-profile">
          Save details
        </Button>
      </div>
    </form>
  );
}

/* ------------------------------------ password ------------------------------------ */

export function PasswordChangeForm({ onDone }: { onDone?: () => void }) {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [errors, setErrors] = useState<Errors>({});
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const parsed = passwordChangeSchema.safeParse({ current, next });
    if (!parsed.success) {
      setErrors(fieldErrors(parsed.error));
      return;
    }
    setErrors({});
    setBusy(true);
    const ok = await attempt(() => api("/api/account/password", { body: parsed.data }), setErrors);
    setBusy(false);
    if (ok) {
      setCurrent("");
      setNext("");
      toast.success("Password changed. Other devices have been signed out.");
      onDone?.();
    }
  };

  return (
    <form onSubmit={submit} noValidate className="space-y-3.5" data-testid="password-form">
      <PasswordField label="Current password" name="currentPassword" autoComplete="current-password" value={current} onChange={setCurrent} error={errors.current} />
      <PasswordField label="New password" name="newPassword" autoComplete="new-password" value={next} onChange={setNext} error={errors.next} hint={PASSWORD_HINT} />
      <div className="flex justify-end">
        <Button type="submit" variant="primary" loading={busy} data-testid="save-password">
          Change password
        </Button>
      </div>
    </form>
  );
}
