"use client";

import { ArrowLeft, ArrowRight, Camera, Check, Clock, MapPin, Pencil, PoundSterling, Send, ShieldCheck, UserRound, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { CategoryIcon } from "@/components/job/category-icon";
import { BudgetPicker, budgetOf, CategoryPicker, EMPTY_JOB, PostcodeLookup, TimeframePicker, type JobFormValues } from "@/components/job/form-fields";
import { ScopeLists } from "@/components/job/scope";
import { MediaUploader, NO_UPLOADS, type UploaderState } from "@/components/job/media-uploader";
import { BRAND } from "@/lib/brand";
import { categoryOf, CONTACT_METHOD_IDS, CONTACT_METHODS, CUSTOMER_TYPE_IDS, CUSTOMER_TYPES, PROPERTY_TYPE_IDS, PROPERTY_TYPES, TIMEFRAMES } from "@/lib/categories";
import { api, ApiFailure, errorMessage } from "@/lib/client/api";
import { useHydrated } from "@/lib/client/hooks";
import { firstName, formatBudget, plural } from "@/lib/format";
import { customerJobSchema, fieldErrors, LIMITS } from "@/lib/schemas";
import { PHOTOS_MATTER, PHOTOS_NEEDED, SCOPE_MATTERS, SCOPE_MAX } from "@/lib/scope";
import { postStatements, TERMS_PATH } from "@/lib/terms";
import type { MediaDTO } from "@/lib/types";
import { Button } from "../ui/button";
import { ChoiceChips, TextArea, TextField } from "../ui/field";
import { Logo } from "../ui/logo";
import { TickBox } from "../ui/tick";
import { LocationPicker } from "./location-picker";

const STEPS = ["job", "photos", "where", "you", "check"] as const;
type StepId = (typeof STEPS)[number];

const STEP_TITLE: Record<StepId, { title: string; lead: string }> = {
  job: { title: "What needs doing?", lead: "Describe the job, then list what you want included and left out." },
  photos: { title: "Show us the job", lead: "Add at least one photo or video. Please add as many clear photos and videos as you can. They matter more than anything else here." },
  where: { title: "Where and when?", lead: "Tradesmen only see the rough area, never your address." },
  you: { title: "How do we reach you?", lead: `Only ${BRAND.company} sees these. We never pass your number to tradesmen.` },
  check: { title: "Check and send", lead: "Have a quick look over it. You can change anything." },
};

/** Which form fields each step is responsible for, so an error sends the customer to the right one. */
const STEP_FIELDS: Record<StepId, string[]> = {
  job: ["category", "title", "description", "scopeIn", "scopeOut"],
  photos: ["mediaIds"],
  where: ["postcode", "lat", "lng", "addressLine", "timeframe", "budgetMin", "budgetMax", "propertyType", "town", "areaLabel"],
  you: ["customerName", "customerPhone", "customerEmail", "customerType", "preferredContact", "accessNotes"],
  check: [],
};

const draftKey = (draftId: string) => `sf:draft:${draftId}`;

function loadDraft(draftId: string): Partial<JobFormValues> | null {
  try {
    const raw = window.localStorage.getItem(draftKey(draftId));
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    return parsed && typeof parsed === "object" ? (parsed as Partial<JobFormValues>) : null;
  } catch {
    return null;
  }
}

function SummaryRow({ icon, label, onEdit, children }: { icon: ReactNode; label: string; onEdit: () => void; children: ReactNode }) {
  return (
    <div className="flex gap-3 py-3.5">
      <span className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-xl bg-zinc-100 text-zinc-600">{icon}</span>
      <div className="min-w-0 flex-1">
        <p className="text-[11.5px] font-medium uppercase tracking-wider text-zinc-400">{label}</p>
        <div className="text-[14px] leading-relaxed text-zinc-800">{children}</div>
      </div>
      <button type="button" onClick={onEdit} className="flex h-8 shrink-0 items-center gap-1 self-start rounded-lg px-2 text-[12.5px] font-medium text-brand-700 hover:bg-brand-50">
        <Pencil className="size-3" />
        Edit
      </button>
    </div>
  );
}

/**
 * The form a customer fills in, one small step at a time: from the link they
 * were sent, or from their account. Written for a phone held in one hand: big
 * targets, the keyboard that suits each field, and nothing lost if they close
 * the tab and come back.
 */
export function JobWizard({
  base,
  submitUrl,
  draftId,
  prefill,
  pending,
  photosOptional = false,
  footnote,
  onSubmitted,
  onDead,
  onBack,
}: {
  /** The API prefix that authorises this customer: `/api/c/<token>` for a link, `/api/my` for an account. */
  base: string;
  /** Where the finished job is sent. */
  submitUrl: string;
  /** Keeps this form's half-written answers apart from any other form opened on the same device. */
  draftId: string;
  prefill: { name: string; phone: string; email: string };
  pending: MediaDTO[];
  /** Only for the admin filling this in for a customer. The server decides again for itself. */
  photosOptional?: boolean;
  /** The small print under the buttons, e.g. how long the link has left. */
  footnote?: ReactNode;
  /** `job` is missing when it turns out the job had already been sent (a double tap, or another tab). */
  onSubmitted: (job?: { id: string; ref: string }) => void;
  /** The link stopped working while the form was open. Links only. */
  onDead?: () => void;
  /** Shows a way out of the form, for a signed-in customer who changes their mind. */
  onBack?: () => void;
}) {
  const hydrated = useHydrated();
  const [values, setValues] = useState<JobFormValues>({ ...EMPTY_JOB, customerName: prefill.name, customerPhone: prefill.phone, customerEmail: prefill.email });
  const [media, setMedia] = useState<UploaderState>({ ...NO_UPLOADS, media: pending, mediaIds: pending.map((m) => m.id) });
  const [step, setStep] = useState<StepId>("job");
  const [direction, setDirection] = useState(1);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [restored, setRestored] = useState(false);
  const [lookupDown, setLookupDown] = useState(false);
  // The box they tick to send it. Never remembered from last time: it is ticked on the day, or not at all.
  const [agreed, setAgreed] = useState(false);
  const promise = postStatements()[0];
  const top = useRef<HTMLDivElement>(null);

  const set = (change: Partial<JobFormValues>) => {
    setValues((v) => ({ ...v, ...change }));
    setErrors((e) => {
      const next = { ...e };
      for (const key of Object.keys(change)) delete next[key];
      if ("budgetChoice" in change || "budgetMin" in change || "budgetMax" in change) {
        delete next.budgetMin;
        delete next.budgetMax;
      }
      if ("lat" in change) delete next.postcode;
      return next;
    });
  };

  // Pick up where they left off if this form was opened before on this device.
  useEffect(() => {
    const draft = loadDraft(draftId);
    if (draft) {
      setValues((v) => ({ ...v, ...draft }));
      if (draft.title || draft.description || draft.category) setRestored(true);
    }
  }, [draftId]);

  useEffect(() => {
    const timer = setTimeout(() => {
      try {
        window.localStorage.setItem(draftKey(draftId), JSON.stringify(values));
      } catch {
        // Private browsing or a full disk: the form still works, it just won't be remembered.
      }
    }, 400);
    return () => clearTimeout(timer);
  }, [draftId, values]);

  const index = STEPS.indexOf(step);
  const located = values.lat !== null && values.lng !== null;

  const payload = () => ({
    title: values.title,
    description: values.description,
    category: values.category,
    timeframe: values.timeframe,
    ...budgetOf(values),
    propertyType: values.propertyType,
    customerType: values.customerType,
    accessNotes: values.accessNotes,
    scopeIn: values.scopeIn,
    scopeOut: values.scopeOut,
    customerName: values.customerName,
    customerPhone: values.customerPhone,
    customerEmail: values.customerEmail,
    preferredContact: values.preferredContact,
    addressLine: values.addressLine,
    postcode: values.postcode,
    town: values.town,
    areaLabel: values.areaLabel,
    lat: values.lat ?? undefined,
    lng: values.lng ?? undefined,
    mediaIds: media.mediaIds,
    agree: agreed ? [promise.id] : [],
  });

  /** Errors for the whole form, keyed by field. */
  const validate = (): Record<string, string> => {
    const parsed = customerJobSchema.safeParse(payload());
    const found = parsed.success ? {} : fieldErrors(parsed.error);
    if (values.budgetChoice === "") found.budgetMax = "Pick a rough budget, or choose Not sure";
    if (!photosOptional && media.media.length === 0) found.mediaIds = PHOTOS_NEEDED;
    if (!located && !found.postcode) found.postcode = "Press Find so we can place the job on the map";
    return found;
  };

  const go = (to: StepId) => {
    setDirection(STEPS.indexOf(to) > index ? 1 : -1);
    setStep(to);
    setFormError(null);
    requestAnimationFrame(() => top.current?.scrollIntoView({ block: "start" }));
  };

  const next = () => {
    const all = validate();
    const mine = Object.fromEntries(Object.entries(all).filter(([field]) => STEP_FIELDS[step].includes(field)));
    if (Object.keys(mine).length > 0) {
      setErrors((e) => ({ ...e, ...mine }));
      requestAnimationFrame(() => document.querySelector('[data-testid="wizard"] [role="alert"]')?.scrollIntoView({ block: "center", behavior: "smooth" }));
      return;
    }
    if (step === "photos" && media.busy) {
      setFormError("Your photos are still uploading. Give them a moment.");
      return;
    }
    go(STEPS[index + 1]);
  };

  const send = async () => {
    if (sending) return;
    const all = validate();
    if (Object.keys(all).length > 0) {
      setErrors(all);
      // Take them to the first step that has something wrong with it.
      const bad = STEPS.find((s) => STEP_FIELDS[s].some((field) => field in all));
      if (bad) go(bad);
      return;
    }
    if (media.busy) {
      setFormError("Your photos are still uploading. Give them a moment.");
      return;
    }
    if (!agreed) {
      setFormError("Tick the box above to say your details are right, then send.");
      return;
    }
    setSending(true);
    setFormError(null);
    try {
      const made = await api<{ id: string; ref: string }>(submitUrl, { body: payload() });
      try {
        window.localStorage.removeItem(draftKey(draftId));
      } catch {
        // nothing to clear
      }
      onSubmitted(made);
    } catch (error) {
      setSending(false);
      if (error instanceof ApiFailure && error.code === "link_used") {
        // Sent already (a double tap, or another tab): show them their job.
        onSubmitted();
        return;
      }
      if (error instanceof ApiFailure && (error.code === "link_expired" || error.code === "link_revoked") && onDead) {
        onDead();
        return;
      }
      if (error instanceof ApiFailure && Object.keys(error.fields).length > 0) {
        setErrors(error.fields);
        const bad = STEPS.find((s) => STEP_FIELDS[s].some((field) => field in error.fields));
        if (bad) go(bad);
      }
      setFormError(errorMessage(error));
    }
  };

  const category = values.category ? categoryOf(values.category) : null;
  const budget = budgetOf(values);

  return (
    <main className="min-h-dvh bg-zinc-50" data-testid="wizard" data-step={step} data-ready={hydrated}>
      <div ref={top} className="mx-auto flex min-h-dvh w-full max-w-[620px] flex-col bg-white shadow-[0_0_0_1px_rgb(24_24_27/0.05)] sm:my-6 sm:min-h-0 sm:rounded-[28px] sm:shadow-pop">
        <header className="sticky top-0 z-20 rounded-t-[28px] bg-white/95 px-5 pb-3 pt-safe backdrop-blur sm:px-8 sm:pt-6">
          <div className="flex items-center justify-between">
            <Logo />
            <span className="flex items-center gap-3">
              <span className="text-[12.5px] font-medium tabular-nums text-zinc-500">
                Step {index + 1} of {STEPS.length}
              </span>
              {onBack && (
                <button type="button" onClick={onBack} disabled={sending} className="inline-flex h-8 items-center gap-1 rounded-full bg-zinc-100 px-3 text-[12.5px] font-medium text-zinc-700 hover:bg-zinc-200" data-testid="wizard-cancel">
                  <X className="size-3.5" />
                  Cancel
                </button>
              )}
            </span>
          </div>
          <div className="mt-3 flex gap-1.5" role="progressbar" aria-valuemin={1} aria-valuemax={STEPS.length} aria-valuenow={index + 1} aria-label="Progress">
            {STEPS.map((s, i) => (
              <span key={s} className="h-1 flex-1 overflow-hidden rounded-full bg-zinc-100">
                <motion.span className="block h-full rounded-full bg-brand-500" initial={false} animate={{ width: i <= index ? "100%" : "0%" }} transition={{ duration: 0.35, ease: "easeOut" }} />
              </span>
            ))}
          </div>
        </header>

        <div className="flex-1 overflow-x-clip px-5 pb-6 pt-4 sm:px-8">
          <AnimatePresence mode="wait" initial={false} custom={direction}>
            <motion.div
              key={step}
              custom={direction}
              initial={{ opacity: 0, x: direction * 28 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: direction * -28 }}
              transition={{ duration: 0.22, ease: "easeOut" }}
            >
              {step === "job" && (
                <p className="mb-4 text-[14px] leading-relaxed text-zinc-600">
                  {prefill.name ? `Hi ${firstName(prefill.name)}. ` : ""}
                  Tell us about the job and we&apos;ll get you prices from tradesmen we trust. It takes about two minutes.
                </p>
              )}
              <h1 className="text-[24px] font-semibold leading-tight tracking-tight text-zinc-900">{STEP_TITLE[step].title}</h1>
              <p className="mt-1.5 text-[14px] leading-relaxed text-zinc-600">{STEP_TITLE[step].lead}</p>

              {step === "job" && restored && (
                <p className="mt-4 flex items-center gap-2 rounded-xl bg-emerald-50 px-3.5 py-2.5 text-[13px] text-emerald-900 ring-1 ring-inset ring-emerald-200">
                  <Check className="size-4 shrink-0 text-emerald-600" />
                  We&apos;ve kept what you wrote last time.
                </p>
              )}

              <div className="mt-6 space-y-5">
                {step === "job" && (
                  <>
                    <CategoryPicker value={values.category} onChange={(c) => set({ category: c })} error={errors.category} />
                    <TextField
                      label="Give it a short title"
                      name="title"
                      placeholder="e.g. Leaking tap in the kitchen"
                      maxLength={LIMITS.title}
                      value={values.title}
                      onChange={(e) => set({ title: e.target.value })}
                      error={errors.title}
                      enterKeyHint="next"
                    />
                    <TextArea
                      label="Describe the job"
                      name="description"
                      rows={5}
                      maxLength={LIMITS.description}
                      placeholder="What's wrong, how long it's been like that, and what you'd like done."
                      value={values.description}
                      onChange={(e) => set({ description: e.target.value })}
                      error={errors.description}
                      hint="The more detail, the more accurate the prices."
                    />
                    <p className="rounded-2xl bg-brand-50 px-4 py-3 text-[13.5px] leading-relaxed text-brand-950 ring-1 ring-inset ring-brand-200" data-testid="scope-matters">
                      {SCOPE_MATTERS}
                    </p>
                    <TextArea
                      label="What do you want included?"
                      optional
                      name="scopeIn"
                      rows={4}
                      maxLength={SCOPE_MAX}
                      placeholder={"e.g. Take out the old tap\nFit the new one\nTake the old one away"}
                      value={values.scopeIn}
                      onChange={(e) => set({ scopeIn: e.target.value })}
                      error={errors.scopeIn}
                    />
                    <TextArea
                      label="What should be left out?"
                      optional
                      name="scopeOut"
                      rows={3}
                      maxLength={SCOPE_MAX}
                      placeholder={"e.g. Don't replace the sink\nI'll do the painting myself"}
                      value={values.scopeOut}
                      onChange={(e) => set({ scopeOut: e.target.value })}
                      error={errors.scopeOut}
                      hint="Tradesmen will see both lists. Please leave out phone numbers, emails and web addresses."
                    />
                  </>
                )}

                {step === "photos" && (
                  <>
                    <div className="flex gap-3 rounded-2xl bg-amber-50 p-4 ring-2 ring-inset ring-amber-300" data-testid="photos-matter">
                      <Camera className="mt-0.5 size-6 shrink-0 text-amber-600" />
                      <div>
                        <p className="text-[16px] font-semibold leading-snug text-amber-950">Photos and videos are really important</p>
                        <p className="mt-1 text-[14px] leading-relaxed text-amber-950">{PHOTOS_MATTER}</p>
                      </div>
                    </div>
                    {!photosOptional&&BRAND.phone&&<a className="block rounded-xl bg-zinc-900 p-3 text-sm font-semibold text-white" href={"sms:"+BRAND.phone+"?body="+encodeURIComponent("Please call me back about an urgent job. I cannot safely take a photo.")}>Can’t take a photo safely? Request a callback by text</a>}
                    <MediaUploader uploadsUrl={`${base}/uploads`} removeUrl={(id) => `${base}/uploads/${id}`} initial={media.media} onChange={setMedia} />
                    {photosOptional && (
                      <p className="rounded-xl bg-zinc-900 px-3.5 py-2.5 text-[12.5px] leading-relaxed text-white" data-testid="photos-optional">
                        You&apos;re signed in as admin, so you can skip this and add photos later. The customer can&apos;t.
                      </p>
                    )}
                    <ul className="space-y-1.5 rounded-2xl bg-zinc-50 p-4 text-[13px] leading-relaxed text-zinc-600">
                      <li className="flex gap-2">
                        <Camera className="mt-0.5 size-4 shrink-0 text-zinc-400" />
                        Show the whole area, then take close-ups of everything you want done. In a video, say what&apos;s included and what isn&apos;t.
                      </li>
                      <li className="flex gap-2">
                        <ShieldCheck className="mt-0.5 size-4 shrink-0 text-zinc-400" />
                        Tradesmen will see these. Avoid door numbers, post and faces.
                      </li>
                    </ul>
                    {errors.mediaIds && media.media.length === 0 && (
                      <p role="alert" className="rounded-xl bg-red-50 px-3.5 py-3 text-[13.5px] leading-relaxed text-red-800 ring-1 ring-inset ring-red-200" data-testid="no-photos">
                        {errors.mediaIds}
                      </p>
                    )}
                  </>
                )}

                {step === "where" && (
                  <>
                    <PostcodeLookup
                      geoUrl={`${base}/geo`}
                      label="Postcode of the property"
                      value={values.postcode}
                      onChange={(postcode) => setValues((v) => ({ ...v, postcode, lat: null, lng: null, town: "", areaLabel: "" }))}
                      found={located ? values.areaLabel || "Location set" : null}
                      error={errors.postcode || errors.lat}
                      onUnavailable={() => setLookupDown(true)}
                      onFound={(place) => set({ lat: place.lat, lng: place.lng, town: place.town, areaLabel: place.areaLabel, postcode: place.postcode })}
                    />
                    {(located || lookupDown) && (
                      <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} transition={{ duration: 0.25 }}>
                        <LocationPicker value={located ? { lng: values.lng as number, lat: values.lat as number } : null} onChange={(p) => set({ lat: p.lat, lng: p.lng })} />
                      </motion.div>
                    )}
                    <TextField
                      label="House number and street"
                      optional
                      name="address"
                      autoComplete="address-line1"
                      value={values.addressLine}
                      onChange={(e) => set({ addressLine: e.target.value })}
                      hint="Only given to the tradesman who gets the job."
                    />
                    <div>
                      <p className="mb-2 text-[13px] font-medium text-zinc-800">How soon do you need it done?</p>
                      <TimeframePicker value={values.timeframe} onChange={(t) => set({ timeframe: t })} error={errors.timeframe} />
                    </div>
                    <div>
                      <p className="mb-2 text-[13px] font-medium text-zinc-800">Do you have a budget in mind?</p>
                      <BudgetPicker values={values} onChange={set} error={errors.budgetMax || errors.budgetMin} />
                    </div>
                    <ChoiceChips label="What kind of property is it?" size="sm" allowNone value={values.propertyType} onChange={(v) => set({ propertyType: v })} options={PROPERTY_TYPE_IDS.map((id) => ({ value: id as string, label: PROPERTY_TYPES[id] }))} />
                  </>
                )}

                {step === "you" && (
                  <>
                    <TextField label="Your name" name="name" autoComplete="name" value={values.customerName} onChange={(e) => set({ customerName: e.target.value })} error={errors.customerName} />
                    <TextField label="Mobile number" name="phone" type="tel" inputMode="tel" autoComplete="tel" value={values.customerPhone} onChange={(e) => set({ customerPhone: e.target.value })} error={errors.customerPhone} />
                    <TextField label="Email" optional name="email" type="email" inputMode="email" autoComplete="email" value={values.customerEmail} onChange={(e) => set({ customerEmail: e.target.value })} error={errors.customerEmail} />
                    <ChoiceChips label="Best way to reach you" size="sm" allowNone value={values.preferredContact} onChange={(v) => set({ preferredContact: v })} options={CONTACT_METHOD_IDS.map((id) => ({ value: id as string, label: CONTACT_METHODS[id] }))} />
                    <ChoiceChips label="You are the" size="sm" allowNone value={values.customerType} onChange={(v) => set({ customerType: v })} options={CUSTOMER_TYPE_IDS.map((id) => ({ value: id as string, label: CUSTOMER_TYPES[id] }))} />
                    <TextArea
                      label="Anything about access?"
                      optional
                      name="access"
                      rows={2}
                      maxLength={600}
                      placeholder="Parking, when someone's in, pets…"
                      value={values.accessNotes}
                      onChange={(e) => set({ accessNotes: e.target.value })}
                    />
                  </>
                )}

                {step === "check" && (
                  <div className="divide-y divide-zinc-100 rounded-2xl ring-1 ring-inset ring-zinc-200" data-testid="summary">
                    <div className="px-4">
                      <SummaryRow icon={category ? <CategoryIcon category={category.id} /> : <Check className="size-4" />} label={category?.label ?? "Job"} onEdit={() => go("job")}>
                        <p className="font-semibold text-zinc-900">{values.title}</p>
                        <p className="line-clamp-3 whitespace-pre-line text-zinc-600">{values.description}</p>
                        <ScopeLists scope={{ included: values.scopeIn.trim(), excluded: values.scopeOut.trim() }} included="You want included" excluded="You want left out" className="mt-2" testId="summary-scope" />
                      </SummaryRow>
                    </div>
                    <div className="px-4">
                      <SummaryRow icon={<Camera className="size-4" />} label="Photos and videos" onEdit={() => go("photos")}>
                        {media.media.length === 0 ? (
                          <span className="text-zinc-500">None added. {PHOTOS_MATTER}</span>
                        ) : (
                          <span className="mt-1 flex flex-wrap gap-1.5">
                            {media.media.slice(0, 6).map((m) => (
                              // eslint-disable-next-line @next/next/no-img-element -- served by our access-checked media route
                              <img key={m.id} src={m.thumbUrl ?? m.url} alt="" className="size-12 rounded-lg bg-zinc-100 object-cover" />
                            ))}
                            {media.media.length > 6 && <span className="grid size-12 place-items-center rounded-lg bg-zinc-100 text-xs font-medium text-zinc-600">+{media.media.length - 6}</span>}
                          </span>
                        )}
                      </SummaryRow>
                    </div>
                    <div className="px-4">
                      <SummaryRow icon={<MapPin className="size-4" />} label="Where" onEdit={() => go("where")}>
                        {[values.addressLine, values.postcode].filter(Boolean).join(", ")}
                        {values.areaLabel && <span className="block text-[13px] text-zinc-500">{values.areaLabel}</span>}
                      </SummaryRow>
                    </div>
                    <div className="grid grid-cols-2 px-4">
                      <div className="flex gap-3 py-3.5">
                        <span className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-xl bg-zinc-100 text-zinc-600">
                          <Clock className="size-4" />
                        </span>
                        <div>
                          <p className="text-[11.5px] font-medium uppercase tracking-wider text-zinc-400">When</p>
                          <p className="text-[14px] text-zinc-800">{values.timeframe ? TIMEFRAMES[values.timeframe].label : "Not said"}</p>
                        </div>
                      </div>
                      <div className="flex gap-3 py-3.5">
                        <span className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-xl bg-zinc-100 text-zinc-600">
                          <PoundSterling className="size-4" />
                        </span>
                        <div>
                          <p className="text-[11.5px] font-medium uppercase tracking-wider text-zinc-400">Budget</p>
                          <p className="text-[14px] text-zinc-800">{values.budgetChoice === "unsure" ? "Not sure" : formatBudget(budget.budgetMin, budget.budgetMax)}</p>
                        </div>
                      </div>
                    </div>
                    <div className="px-4">
                      <SummaryRow icon={<UserRound className="size-4" />} label="Your details" onEdit={() => go("you")}>
                        {values.customerName}
                        <span className="block text-[13px] text-zinc-500">{[values.customerPhone, values.customerEmail].filter(Boolean).join(" · ")}</span>
                      </SummaryRow>
                    </div>
                  </div>
                )}

                {step === "check" && (
                  <div>
                    <TickBox
                      testId="tick-accurate"
                      checked={agreed}
                      onChange={(on) => {
                        setAgreed(on);
                        if (on) setFormError(null);
                      }}
                    >
                      {promise.text}
                    </TickBox>
                    <p className="mt-2.5 text-[12.5px] leading-relaxed text-zinc-500">
                      Sending a job costs nothing and commits you to nothing. You only agree to anything when you accept a price.{" "}
                      <a href={TERMS_PATH.customer} target="_blank" rel="noreferrer" className="font-medium text-brand-700 underline underline-offset-2">
                        Read the terms
                      </a>
                    </p>
                  </div>
                )}
              </div>
            </motion.div>
          </AnimatePresence>
        </div>

        <footer className="sticky bottom-0 z-20 rounded-b-[28px] border-t border-zinc-100 bg-white/95 px-5 pt-3 backdrop-blur pb-safe sm:px-8 sm:pb-5">
          {formError && (
            <p role="alert" className="mb-3 rounded-xl bg-red-50 px-3.5 py-2.5 text-[13px] text-red-700 ring-1 ring-inset ring-red-200">
              {formError}
            </p>
          )}
          <div className="flex items-center gap-2">
            {index > 0 && (
              <Button variant="ghost" size="lg" onClick={() => go(STEPS[index - 1])} disabled={sending} className="px-3.5" data-testid="wizard-back">
                <ArrowLeft className="size-4" />
                Back
              </Button>
            )}
            {step === "check" ? (
              <Button variant="brand" size="lg" onClick={() => void send()} loading={sending} className="flex-1" data-testid="wizard-send">
                <Send className="size-4" />
                Send my job
              </Button>
            ) : (
              <Button variant="primary" size="lg" onClick={next} className="flex-1" data-testid="wizard-next" disabled={step === "photos" && media.busy}>
                {step === "photos" ? (media.busy ? "Uploading…" : media.media.length === 0 ? (photosOptional ? "Continue without photos" : "Continue") : `Continue with ${plural(media.media.length, "file")}`) : "Continue"}
                {!(step === "photos" && media.busy) && <ArrowRight className="size-4" />}
              </Button>
            )}
          </div>
          {footnote && <p className="mt-2.5 text-center text-[11.5px] text-zinc-400">{footnote}</p>}
        </footer>
      </div>
    </main>
  );
}
