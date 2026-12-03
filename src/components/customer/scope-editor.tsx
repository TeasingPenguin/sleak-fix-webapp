"use client";

import { Pencil } from "lucide-react";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { api, ApiFailure, errorMessage } from "@/lib/client/api";
import { hasScope, SCOPE_MATTERS, SCOPE_MAX } from "@/lib/scope";
import type { CustomerJob } from "@/lib/types";
import { Button } from "../ui/button";
import { TextArea } from "../ui/field";

/**
 * Where a customer changes what they want done and left out, until they accept
 * a price. This is how they disagree with a tradesman's scope: they change
 * their own, and every price waits until its tradesman has checked it.
 */
export function ScopeEditor({ job, url, refresh, preview }: { job: CustomerJob; url: string; refresh: () => unknown; preview: boolean }) {
  // What was on screen when they pressed Edit, so a change made elsewhere meanwhile is noticed rather than written over.
  const [editing, setEditing] = useState<{ included: string; excluded: string; seen: number } | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  if (job.status !== "open" || preview) return null;

  if (!editing) {
    return (
      <Button variant="secondary" size="sm" className="mt-3 h-9 px-3.5" onClick={() => setEditing({ ...job.scope, seen: job.scopeVersion })} data-testid="scope-edit">
        <Pencil className="size-3.5" />
        {hasScope(job.scope) ? "Change what's included" : "Say what's included"}
      </Button>
    );
  }

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setErrors({});
    try {
      await api(url, { method: "PUT", body: { scopeIn: editing.included, scopeOut: editing.excluded, seen: editing.seen } });
      toast.success("Saved");
      setEditing(null);
    } catch (error) {
      if (error instanceof ApiFailure && Object.keys(error.fields).length > 0) setErrors(error.fields);
      else toast.error(errorMessage(error));
      if (error instanceof ApiFailure && error.code === "changed") setEditing(null);
    }
    await refresh();
    setBusy(false);
  };

  return (
    <form onSubmit={save} noValidate className="mt-3 space-y-3 rounded-2xl bg-white p-4 ring-1 ring-inset ring-zinc-200" data-testid="scope-form">
      <p className="text-[13px] leading-relaxed text-zinc-700">{SCOPE_MATTERS}</p>
      <TextArea label="What do you want included?" name="scopeIn" rows={4} maxLength={SCOPE_MAX} value={editing.included} onChange={(e) => setEditing({ ...editing, included: e.target.value })} error={errors.scopeIn} />
      <TextArea label="What should be left out?" name="scopeOut" rows={3} maxLength={SCOPE_MAX} value={editing.excluded} onChange={(e) => setEditing({ ...editing, excluded: e.target.value })} error={errors.scopeOut} />
      {job.quoteCount > 0 && <p className="text-[12.5px] leading-relaxed text-amber-800">If you change this, each tradesman has to check their price before you can accept it.</p>}
      <div className="flex gap-2">
        <Button type="submit" variant="primary" size="sm" className="h-9 px-3.5" loading={busy} data-testid="scope-save">
          Save
        </Button>
        <Button variant="ghost" size="sm" className="h-9" disabled={busy} onClick={() => setEditing(null)}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
