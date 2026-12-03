"use client";

import { MapPin, MapPinPlus } from "lucide-react";
import { useState, type FormEvent, type ReactNode } from "react";
import { toast } from "sonner";
import { BudgetPicker, budgetChoiceFor, budgetOf, CategoryPicker, EMPTY_JOB, PostcodeLookup, TimeframePicker, type JobFormValues } from "@/components/job/form-fields";
import { MediaUploader, type UploaderState } from "@/components/job/media-uploader";
import { CONTACT_METHOD_IDS, CONTACT_METHODS, CUSTOMER_TYPE_IDS, CUSTOMER_TYPES, PROPERTY_TYPE_IDS, PROPERTY_TYPES } from "@/lib/categories";
import { api, ApiFailure, errorMessage } from "@/lib/client/api";
import { cn } from "@/lib/cn";
import { adminJobSchema, fieldErrors, LIMITS } from "@/lib/schemas";
import { SCOPE_MAX } from "@/lib/scope";
import type { AdminJob, PostcodeResult } from "@/lib/types";
import { Button } from "../ui/button";
import { Dialog, DialogHeader } from "../ui/dialog";
import { ChoiceChips, TextArea, TextField } from "../ui/field";
import { Segmented } from "../ui/segmented";

export type EditorTarget = { kind: "create" } | { kind: "edit"; job: AdminJob };

/** A spot the admin clicked on the main map, and what we found there. */
export type PickedPlace = { lng: number; lat: number; place: PostcodeResult | null; loading: boolean };

type Props = {
  /** What is being edited, or null when the editor is closed. */
  target: EditorTarget | null;
  /** True while the admin is out on the map choosing a location: the form steps aside but keeps its contents. */
  hidden: boolean;
  picked: PickedPlace | null;
  onPickOnMap: (current: { lng: number; lat: number } | null) => void;
  onClose: () => void;
  onSaved: (jobId: string) => void;
};

function fromJob(job: AdminJob): JobFormValues {
  return {
    title: job.title,
    description: job.description,
    category: job.category,
    timeframe: job.timeframe,
    ...budgetChoiceFor(job.budgetMin, job.budgetMax),
    propertyType: job.propertyType,
    customerType: job.customer.type,
    accessNotes: job.accessNotes,
    scopeIn: job.scope.included,
    scopeOut: job.scope.excluded,
    customerName: job.customer.name,
    customerPhone: job.customer.phone,
    customerEmail: job.customer.email,
    preferredContact: job.customer.preferredContact,
    addressLine: job.addressLine,
    postcode: job.postcode,
    town: job.town,
    areaLabel: job.areaLabel,
    lat: job.lat,
    lng: job.lng,
  };
}

function Group({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <fieldset className="border-t border-zinc-100 px-5 py-5 first:border-t-0 sm:px-6">
      <legend className="float-left mb-3 w-full">
        <span className="block text-[15px] font-semibold tracking-tight text-zinc-900">{title}</span>
        {hint && <span className="block text-[13px] text-zinc-500">{hint}</span>}
      </legend>
      <div className="clear-both space-y-4">{children}</div>
    </fieldset>
  );
}

/**
 * The admin's form for adding a job by hand, or correcting one a customer
 * sent. The location can be typed as a postcode or clicked on the main map.
 */
export function JobEditor(props: Props) {
  if (!props.target) return null;
  // A fresh form for each thing edited; the key throws away the last one's state.
  return <EditorBody key={props.target.kind === "edit" ? props.target.job.id : "create"} {...props} target={props.target} />;
}

function EditorBody({ target, hidden, picked, onPickOnMap, onClose, onSaved }: Props & { target: EditorTarget }) {
  const editing = target.kind === "edit" ? target.job : null;
  const [values, setValues] = useState<JobFormValues>(() => (editing ? fromJob(editing) : EMPTY_JOB));
  const [adminNotes, setAdminNotes] = useState(editing?.adminNotes ?? "");
  const [status, setStatus] = useState<"open" | "paused">("open");
  // Kept here, above the dialog, so uploads survive the form stepping aside while a spot is picked on the map.
  const [media, setMedia] = useState<UploaderState>({ media: editing?.media ?? [], mediaIds: editing?.media.map((m) => m.id) ?? [], busy: false });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [draftKey] = useState(() => `d${crypto.randomUUID().replace(/-/g, "")}`);

  const set = (change: Partial<JobFormValues>) => setValues((v) => ({ ...v, ...change }));

  // Take on a location chosen on the map as soon as its lookup has finished.
  const [appliedPick, setAppliedPick] = useState<PickedPlace | null>(null);
  if (picked && !picked.loading && picked !== appliedPick) {
    setAppliedPick(picked);
    setValues((v) => ({
      ...v,
      lat: picked.lat,
      lng: picked.lng,
      postcode: picked.place?.postcode ?? "",
      town: picked.place?.town ?? "",
      areaLabel: picked.place?.areaLabel ?? "",
    }));
    setErrors((e) => ({ ...e, lat: "", postcode: "" }));
  }

  const located = values.lat !== null && values.lng !== null;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (saving) return;
    if (media.busy) {
      toast.message("Photos are still uploading. Give them a moment.");
      return;
    }
    const payload = {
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
      adminNotes,
      status,
      draftKey,
    };
    const parsed = adminJobSchema.safeParse(payload);
    if (!parsed.success) {
      const found = fieldErrors(parsed.error);
      setErrors(found);
      setFormError("A few things need a look before this can be saved.");
      requestAnimationFrame(() => document.querySelector('[data-testid="job-editor"] [aria-invalid="true"], [data-testid="job-editor"] [role="alert"]')?.scrollIntoView({ block: "center", behavior: "smooth" }));
      return;
    }
    setErrors({});
    setFormError(null);
    setSaving(true);
    try {
      if (editing) {
        // Status is changed from the job window, not here.
        const { status: _status, ...patch } = parsed.data;
        void _status;
        await api(`/api/admin/jobs/${editing.id}`, { method: "PATCH", body: patch });
        toast.success("Job updated");
        onSaved(editing.id);
      } else {
        const created = await api<{ id: string; ref: string }>("/api/admin/jobs", { body: parsed.data });
        toast.success(`${created.ref} is on the map`);
        onSaved(created.id);
      }
    } catch (error) {
      setSaving(false);
      if (error instanceof ApiFailure && Object.keys(error.fields).length > 0) setErrors(error.fields);
      setFormError(errorMessage(error));
    }
  };

  return (
    <Dialog
      open={!hidden}
      onOpenChange={(open) => !open && onClose()}
      title={editing ? `Edit ${editing.ref}` : "Add a job"}
      description="Job details"
      className="sm:max-w-[720px]"
      sticky
    >
      <form onSubmit={submit} noValidate className="flex min-h-0 flex-1 flex-col" data-testid="job-editor">
        <DialogHeader title={editing ? `Edit ${editing.ref}` : "Add a job"} subtitle={editing ? "Changes show on the map straight away." : "For a customer who rang, messaged, or was quoted in person."} />

        <div className="scroll-slim min-h-0 flex-1 overflow-y-auto overscroll-contain">
          <Group title="Photos and videos" hint="Optional. You can add them later with Edit. The first one becomes the photo on the map.">
            <MediaUploader uploadsUrl={`/api/admin/uploads?draft=${draftKey}`} removeUrl={(id) => `/api/admin/media/${id}`} initial={media.media} onChange={setMedia} />
          </Group>

          <Group title="What needs doing">
            <CategoryPicker value={values.category} onChange={(category) => set({ category })} error={errors.category} />
            <TextField label="Title" name="title" placeholder="e.g. Replace kitchen tap" maxLength={LIMITS.title} value={values.title} onChange={(e) => set({ title: e.target.value })} error={errors.title} />
            <TextArea
              label="Description"
              optional
              name="description"
              rows={4}
              maxLength={LIMITS.description}
              placeholder="What's wrong, what they want done, anything a tradesman should know before pricing."
              value={values.description}
              onChange={(e) => set({ description: e.target.value })}
              error={errors.description}
            />
            <TextArea
              label="Wants included"
              optional
              name="scopeIn"
              rows={3}
              maxLength={SCOPE_MAX}
              value={values.scopeIn}
              onChange={(e) => set({ scopeIn: e.target.value })}
              error={errors.scopeIn}
              hint="Until a price is accepted, you can change these lists. Tradesmen then have to check any prices already sent."
            />
            <TextArea label="Wants left out" optional name="scopeOut" rows={2} maxLength={SCOPE_MAX} value={values.scopeOut} onChange={(e) => set({ scopeOut: e.target.value })} error={errors.scopeOut} />
          </Group>

          <Group title="When and how much">
            <TimeframePicker value={values.timeframe} onChange={(timeframe) => set({ timeframe })} error={errors.timeframe} />
            <div>
              <p className="mb-1.5 text-[13px] font-medium text-zinc-800">Customer&apos;s budget</p>
              <BudgetPicker values={values} onChange={set} error={errors.budgetMax || errors.budgetMin} />
            </div>
          </Group>

          <Group title="Where" hint="Tradesmen only see the rough area until the job is theirs.">
            <div className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-start">
              <PostcodeLookup
                geoUrl="/api/admin/geo"
                value={values.postcode}
                onChange={(postcode) => set({ postcode })}
                found={located ? values.areaLabel || "Location set" : null}
                error={errors.postcode}
                onFound={(place) => {
                  set({ lat: place.lat, lng: place.lng, town: place.town, areaLabel: place.areaLabel, postcode: place.postcode });
                  setErrors((e) => ({ ...e, lat: "" }));
                }}
              />
              <Button
                variant="secondary"
                className="h-11 sm:mt-[26px]"
                data-testid="pick-on-map"
                onClick={() => {
                  if (media.busy) {
                    toast.message("Let the photos finish uploading first.");
                    return;
                  }
                  onPickOnMap(located ? { lng: values.lng as number, lat: values.lat as number } : null);
                }}
              >
                <MapPinPlus className="size-4" />
                {located ? "Move the pin" : "Pick on the map"}
              </Button>
            </div>
            {errors.lat && !located && (
              <p role="alert" className="text-xs text-red-600">
                Find the postcode or pick the spot on the map.
              </p>
            )}
            {located && (
              <p className="flex items-center gap-2 rounded-xl bg-emerald-50 px-3 py-2 text-[13px] text-emerald-900 ring-1 ring-inset ring-emerald-200" data-testid="location-set">
                <MapPin className="size-4 shrink-0 text-emerald-600" />
                <span className="min-w-0 truncate">
                  Pinned{values.areaLabel ? ` in ${values.areaLabel}` : ""}
                  <span className="text-emerald-700/70">
                    {" "}
                    · {values.lat?.toFixed(4)}, {values.lng?.toFixed(4)}
                  </span>
                </span>
              </p>
            )}
            <TextField label="Address" optional name="address" autoComplete="off" placeholder="House number and street" value={values.addressLine} onChange={(e) => set({ addressLine: e.target.value })} error={errors.addressLine} />
            <TextField label="Area shown to tradesmen" optional name="areaLabel" placeholder="e.g. Bispham, Blackpool" value={values.areaLabel} onChange={(e) => set({ areaLabel: e.target.value })} hint="Filled in from the postcode. Change it if it reads oddly." />
          </Group>

          <Group title="Customer" hint="Only you ever see these.">
            <div className="grid gap-3 sm:grid-cols-2">
              <TextField label="Name" optional name="customerName" autoComplete="off" value={values.customerName} onChange={(e) => set({ customerName: e.target.value })} error={errors.customerName} />
              <TextField label="Phone" optional name="customerPhone" type="tel" autoComplete="off" value={values.customerPhone} onChange={(e) => set({ customerPhone: e.target.value })} error={errors.customerPhone} />
            </div>
            <TextField label="Email" optional name="customerEmail" type="email" autoComplete="off" value={values.customerEmail} onChange={(e) => set({ customerEmail: e.target.value })} error={errors.customerEmail} />
            <ChoiceChips label="They are the" size="sm" allowNone value={values.customerType} onChange={(customerType) => set({ customerType })} options={CUSTOMER_TYPE_IDS.map((id) => ({ value: id as string, label: CUSTOMER_TYPES[id] }))} />
            <ChoiceChips label="Best way to reach them" size="sm" allowNone value={values.preferredContact} onChange={(preferredContact) => set({ preferredContact })} options={CONTACT_METHOD_IDS.map((id) => ({ value: id as string, label: CONTACT_METHODS[id] }))} />
            <ChoiceChips label="Property" size="sm" allowNone value={values.propertyType} onChange={(propertyType) => set({ propertyType })} options={PROPERTY_TYPE_IDS.map((id) => ({ value: id as string, label: PROPERTY_TYPES[id] }))} />
            <TextArea label="Access" optional name="accessNotes" rows={2} maxLength={600} placeholder="Parking, key safe, who's in, dogs…" value={values.accessNotes} onChange={(e) => set({ accessNotes: e.target.value })} hint="Passed to the tradesman who gets the job." />
          </Group>

          <Group title="Your notes" hint="Private. Never shown to the customer or tradesmen.">
            <TextArea name="adminNotes" rows={2} maxLength={2000} value={adminNotes} onChange={(e) => setAdminNotes(e.target.value)} aria-label="Your notes" />
          </Group>
        </div>

        <footer className="shrink-0 border-t border-zinc-100 bg-white px-5 py-3.5 pb-safe sm:px-6">
          {formError && (
            <p role="alert" className="mb-3 rounded-xl bg-red-50 px-3.5 py-2.5 text-[13px] text-red-700 ring-1 ring-inset ring-red-200">
              {formError}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            {!editing && (
              <Segmented
                label="When to publish"
                size="sm"
                value={status}
                onChange={setStatus}
                options={[
                  { value: "open", label: "Live now" },
                  { value: "paused", label: "Keep hidden" },
                ]}
              />
            )}
            <span className={cn("ml-auto flex gap-2", editing && "w-full justify-end")}>
              <Button variant="ghost" onClick={onClose}>
                Cancel
              </Button>
              <Button type="submit" variant="brand" loading={saving} disabled={media.busy} data-testid="save-job" className="min-w-[132px]">
                {media.busy ? "Uploading…" : editing ? "Save changes" : status === "open" ? "Put it on the map" : "Save hidden"}
              </Button>
            </span>
          </div>
        </footer>
      </form>
    </Dialog>
  );
}
