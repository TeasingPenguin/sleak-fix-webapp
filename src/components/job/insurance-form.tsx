"use client";

import { Camera, Check } from "lucide-react";
import { useRef, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { api, errorMessage } from "@/lib/client/api";
import { preparePicture, send } from "@/lib/client/upload";
import { cn } from "@/lib/cn";
import type { InsuranceView, TradeProfileView } from "@/lib/types";
import { Button } from "../ui/button";
import { coverWords } from "./trust";

/** The amounts a policy is usually for. Anything else is typed. */
const USUAL_COVER = [1_000_000, 2_000_000, 5_000_000, 10_000_000];

/**
 * Typing in somebody's public liability insurance and sending a photo of the
 * certificate. Used by a tradesman on their own profile, where it waits for
 * the admin, and by the admin wherever the ticks and crosses are, where
 * saving it approves it. The photo goes one way: nobody but the admin is
 * ever sent it back.
 */
export function InsuranceForm({ base, insurance, viewer, onSaved, onClose }: {
  /** The tradesman's API prefix, `/api/t/<key>`. */
  base: string;
  insurance: InsuranceView;
  viewer: "tradesman" | "admin";
  onSaved: (view: TradeProfileView) => unknown;
  onClose?: () => void;
}) {
  const [insurer, setInsurer] = useState(insurance.insurer);
  const [cover, setCover] = useState(insurance.coverPounds == null ? "" : String(insurance.coverPounds));
  const [expires, setExpires] = useState(insurance.expiresOn ?? "");
  const [busy, setBusy] = useState<null | "save" | "photo">(null);
  const [error, setError] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const admin = viewer === "admin";

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const pounds = cover.trim() === "" ? null : Number(cover.replace(/[£,\s]/g, ""));
    if (insurer.trim().length < 2) return setError("Enter who the insurance is with.");
    if (pounds !== null && !(Number.isInteger(pounds) && pounds > 0)) return setError("Enter the cover in whole pounds, like 2000000.");
    if (!expires) return setError("Enter the day the cover runs out. It's on the certificate.");
    setBusy("save");
    setError(null);
    try {
      const view = await api<TradeProfileView>(`${base}/profile/insurance`, { method: "PUT", body: { insurer: insurer.trim(), coverPounds: pounds, expiresOn: expires } });
      await onSaved(view);
      toast.success(admin ? "Saved and approved" : "Saved. Customers will see it once it's been checked");
      onClose?.();
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(null);
    }
  };

  const sendPhoto = async (picked: File | undefined) => {
    if (!picked || busy) return;
    setBusy("photo");
    setError(null);
    try {
      const view = await send<TradeProfileView>("POST", `${base}/profile/insurance`, await preparePicture(picked));
      await onSaved(view);
      toast.success("Certificate photo sent");
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(null);
      if (file.current) file.current.value = "";
    }
  };

  const box = "h-10 w-full rounded-xl bg-white px-3 text-sm text-zinc-900 shadow-sm ring-1 ring-inset ring-zinc-200 focus:outline-none focus:ring-2 focus:ring-brand-500";
  const label = "flex flex-col gap-1 text-[12.5px] font-medium text-zinc-700";
  return (
    <form onSubmit={submit} noValidate className="mt-3 space-y-2.5 rounded-xl bg-zinc-50 p-3 ring-1 ring-inset ring-zinc-200" data-testid="insurance-form">
      <label className={label}>
        Insurer
        <input value={insurer} onChange={(e) => setInsurer(e.target.value)} autoComplete="off" maxLength={100} placeholder="Who the policy is with" className={box} data-testid="insurance-insurer" />
      </label>
      <div className="grid grid-cols-2 gap-2.5">
        <label className={label}>
          Covered for, in pounds
          <input inputMode="numeric" value={cover} onChange={(e) => setCover(e.target.value)} placeholder="2000000" className={cn(box, "tabular-nums")} data-testid="insurance-cover" />
        </label>
        <label className={label}>
          Runs out on
          <input type="date" value={expires} onChange={(e) => setExpires(e.target.value)} className={cn(box, "tabular-nums")} data-testid="insurance-expires" />
        </label>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {USUAL_COVER.map((pounds) => (
          <button key={pounds} type="button" onClick={() => setCover(String(pounds))} className={cn("h-7 rounded-full px-2.5 text-[12px] font-medium ring-1 ring-inset", cover === String(pounds) ? "bg-zinc-900 text-white ring-zinc-900" : "bg-white text-zinc-700 ring-zinc-200 hover:bg-zinc-50")}>
            {coverWords(pounds)}
          </button>
        ))}
      </div>
      <div className="relative flex flex-wrap items-center gap-2 rounded-xl bg-white p-2.5 ring-1 ring-inset ring-zinc-200">
        <span className={cn("flex min-w-0 flex-1 items-center gap-1.5 text-[12.5px]", insurance.hasDoc ? "text-emerald-700" : "text-zinc-600")} data-testid="insurance-doc" data-sent={insurance.hasDoc}>
          {insurance.hasDoc ? <Check className="size-3.5 shrink-0" /> : <Camera className="size-3.5 shrink-0 text-zinc-400" />}
          {insurance.hasDoc ? "A photo of the certificate is in" : "Add a photo or screenshot of the certificate"}
        </span>
        <Button variant="secondary" size="sm" loading={busy === "photo"} onClick={() => file.current?.click()} data-testid="insurance-photo">
          {insurance.hasDoc ? "Replace" : "Add photo"}
        </Button>
        <input ref={file} type="file" accept="image/*" className="sr-only" tabIndex={-1} onChange={(e) => void sendPhoto(e.target.files?.[0])} data-testid="insurance-file" />
      </div>
      {error && <p className="text-[12.5px] text-red-600" role="alert">{error}</p>}
      <div className="flex items-center justify-between gap-2">
        <p className="text-[12px] leading-snug text-zinc-500">{admin ? "Check it against the certificate first. Saving approves it." : "Copy these from your certificate. We check them before customers see the tick."}</p>
        <span className="flex shrink-0 gap-1.5">
          {onClose && (
            <Button variant="ghost" size="sm" onClick={onClose} disabled={busy !== null}>
              Cancel
            </Button>
          )}
          <Button type="submit" variant="primary" size="sm" loading={busy === "save"} data-testid="insurance-save">
            Save
          </Button>
        </span>
      </div>
    </form>
  );
}
