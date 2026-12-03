"use client";

import { useState } from "react";
import { toast } from "sonner";
import { CategoryIcon } from "@/components/job/category-icon";
import { CATEGORY_LIST, type CategoryId } from "@/lib/categories";
import { api, errorMessage } from "@/lib/client/api";
import { cn } from "@/lib/cn";
import { Button } from "../ui/button";
import { Dialog, DialogHeader } from "../ui/dialog";

/** The trades somebody can do, to press on and off. Used wherever they are chosen. */
export function TradeToggles({ value, onChange, roomy = false }: { value: CategoryId[]; onChange: (next: CategoryId[]) => void; roomy?: boolean }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {CATEGORY_LIST.filter((c) => c.id !== "other").map((c) => {
        const on = value.includes(c.id);
        return (
          <button
            key={c.id}
            type="button"
            aria-pressed={on}
            data-testid={`trade-${c.id}`}
            onClick={() => onChange(on ? value.filter((id) => id !== c.id) : [...value, c.id])}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-full font-medium ring-1 ring-inset transition-colors",
              roomy ? "h-11 px-3.5 text-[14px]" : "h-8 px-2.5 text-[12.5px]",
              on ? "bg-zinc-900 text-white ring-zinc-900" : "bg-white text-zinc-700 ring-zinc-200 hover:ring-zinc-300",
            )}
          >
            <CategoryIcon category={c.id} className={roomy ? "size-4" : "size-3.5"} />
            {c.short}
          </button>
        );
      })}
    </div>
  );
}

function Editor({ url, trades, own, onSaved, onClose }: { url: string; trades: CategoryId[]; own: boolean; onSaved: () => unknown; onClose: () => void }) {
  const [picked, setPicked] = useState(trades);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      await api(url, { method: "PUT", body: { trades: picked } });
      await onSaved();
      toast.success("Trades saved");
      onClose();
    } catch (error) {
      toast.error(errorMessage(error));
      setBusy(false);
    }
  };
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="trades-dialog">
      <DialogHeader title={own ? "Your trades" : "Edit trades"} subtitle={own ? "Pick all the work you can do" : "Pick all the work they can do"} />
      <div className="scroll-slim min-h-0 flex-1 overflow-y-auto overscroll-contain p-4 sm:p-5">
        <TradeToggles value={picked} onChange={setPicked} roomy />
        <p className="mt-4 text-[13px] leading-relaxed text-zinc-600">
          {own ? "The map starts with jobs in these trades. You can still look at the others. We may also text you about new jobs nearby." : "Their map starts with jobs in these trades, and they can be alerted to new ones nearby."}
        </p>
      </div>
      <div className="flex justify-end gap-2 border-t border-zinc-100 p-4 pb-safe">
        <Button variant="secondary" onClick={onClose} disabled={busy}>
          Cancel
        </Button>
        <Button variant="primary" loading={busy} onClick={() => void save()} data-testid="save-trades">
          Save
        </Button>
      </div>
    </div>
  );
}

/** Changes what somebody can do: the tradesman for themselves (`own`), or the admin for them. */
export function TradesDialog({ open, onClose, ...rest }: { open: boolean; onClose: () => void; url: string; trades: CategoryId[]; own: boolean; onSaved: () => unknown }) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()} title={rest.own ? "Your trades" : "Edit trades"} className="sm:max-w-lg">
      {open && <Editor {...rest} onClose={onClose} />}
    </Dialog>
  );
}
