"use client";

import { KeyRound, Plus, Trash2 } from "lucide-react";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import useSWR from "swr";
import { apiGuide } from "@/lib/api-guide";
import { api, ApiFailure, errorMessage } from "@/lib/client/api";
import { useAction } from "@/lib/client/use-action";
import { formatDay, plural, timeAgo } from "@/lib/format";
import type { ApiKeyDTO } from "@/lib/types";
import { Button } from "../ui/button";
import { CopyButton } from "../ui/copy-button";
import { ConfirmDialog, Dialog, DialogHeader } from "../ui/dialog";
import { TextField } from "../ui/field";

/** The keys developers and other tools add jobs with. Each is shown once, when it's made. */
export function ApiKeysDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()} title="API keys" className="sm:max-w-lg">
      <Keys />
    </Dialog>
  );
}

function Keys() {
  const query = useSWR<{ keys: ApiKeyDTO[]; now: number }, ApiFailure>("/api/admin/api-keys", (url: string) => api(url), {});
  const { pending, run } = useAction(() => query.mutate());
  const [name, setName] = useState("");
  const [problem, setProblem] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [made, setMade] = useState<{ name: string; key: string } | null>(null);
  const [removing, setRemoving] = useState<ApiKeyDTO | null>(null);
  const keys = query.data?.keys ?? [];
  const now = query.data?.now ?? 0;

  const create = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setProblem(undefined);
    try {
      const { key } = await api<{ key: string }>("/api/admin/api-keys", { body: { name } });
      setMade({ name: name.trim(), key });
      setName("");
      void query.mutate();
    } catch (error) {
      if (error instanceof ApiFailure && error.fields.name) setProblem(error.fields.name);
      else toast.error(errorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="api-keys-dialog">
      <DialogHeader title="API keys" subtitle="Let your developers and tools add jobs" />
      <div className="scroll-slim min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain bg-zinc-50/60 p-4 pb-safe sm:p-5">
        <p className="text-[13px] leading-relaxed text-zinc-600">
          Give each person or tool a key of their own. A key can add jobs with photos and videos, and check the ones it added. It can&apos;t see anything else here. Jobs arrive paused for you to check, unless the request says to put them live.
        </p>
        <CopyButton variant="secondary" size="sm" className="h-9" text={() => apiGuide(window.location.origin)} copiedLabel="Guide copied" data-testid="copy-api-guide">
          Copy the developer guide
        </CopyButton>

        {made ? (
          <div className="space-y-3 rounded-2xl bg-emerald-50 p-4 ring-1 ring-inset ring-emerald-200" data-testid="api-key-made">
            <p className="text-[13.5px] font-semibold text-emerald-900">Key made for {made.name}</p>
            <p className="text-[12.5px] leading-relaxed text-emerald-900">Copy it now: you won&apos;t be able to see it again. Send it to them privately, in a password manager if you can.</p>
            <code className="block break-all rounded-xl bg-white p-3 font-mono text-[12px] text-zinc-800 ring-1 ring-inset ring-emerald-200" data-testid="api-key-value">
              {made.key}
            </code>
            <div className="flex gap-2">
              <CopyButton variant="primary" size="sm" className="h-9" text={made.key}>
                Copy key
              </CopyButton>
              <Button variant="ghost" size="sm" className="h-9" onClick={() => setMade(null)}>
                Done
              </Button>
            </div>
          </div>
        ) : (
          <form onSubmit={create} noValidate className="space-y-3 rounded-2xl bg-white p-4 ring-1 ring-inset ring-zinc-200">
            <TextField label="Who or what is it for?" name="apiKeyName" autoComplete="off" maxLength={60} placeholder="e.g. Alex, or the GoHighLevel automation" value={name} onChange={(e) => setName(e.target.value)} error={problem} />
            <Button type="submit" variant="primary" size="sm" className="h-9" loading={busy} data-testid="create-api-key">
              <Plus className="size-4" />
              Make a key
            </Button>
          </form>
        )}

        {query.error ? (
          <p className="text-[13px] text-red-700">{errorMessage(query.error)}</p>
        ) : query.data && keys.length === 0 ? (
          <p className="py-4 text-center text-[13px] text-zinc-500">No keys yet.</p>
        ) : (
          <ul className="space-y-2.5">
            {keys.map((key) => (
              <li key={key.id} className="flex items-center gap-3 rounded-2xl bg-white p-3.5 ring-1 ring-inset ring-zinc-200" data-testid="api-key">
                <KeyRound className="size-4 shrink-0 text-zinc-500" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[14px] font-semibold text-zinc-900">{key.name}</p>
                  <p className="text-[12px] leading-relaxed text-zinc-500">
                    Ends in {key.hint} · made {formatDay(key.createdAt)} · {plural(key.jobs, "job")} · {key.lastUsedAt ? `last used ${timeAgo(key.lastUsedAt, now)}` : "not used yet"}
                  </p>
                </div>
                <button type="button" aria-label={`Turn off the key for ${key.name}`} onClick={() => setRemoving(key)} className="grid size-9 shrink-0 place-items-center rounded-lg text-zinc-500 hover:bg-red-50 hover:text-red-700" data-testid="revoke-api-key">
                  <Trash2 className="size-4" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(next) => !next && setRemoving(null)}
        title="Turn this key off?"
        body={`Anything using the key for ${removing?.name ?? ""} stops working straight away, and it can't be turned back on. The jobs it added stay.`}
        confirmLabel="Turn off"
        loading={pending === "revoke"}
        onConfirm={async () => {
          if (removing) await run("revoke", () => api(`/api/admin/api-keys/${removing.id}`, { method: "DELETE" }), "Key turned off");
          setRemoving(null);
        }}
      />
    </div>
  );
}
