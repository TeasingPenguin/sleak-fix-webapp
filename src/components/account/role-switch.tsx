"use client";

import { HardHat, House } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { api, errorMessage } from "@/lib/client/api";
import { leaveFor } from "@/lib/client/navigate";
import { cn } from "@/lib/cn";
import type { MeDTO } from "@/lib/types";

/**
 * The pill at the top of the map for somebody with both a tradesman's account
 * and a customer's: which they are looking as, and a press to swap. It is only
 * put on the page when the server found both (`otherAccount`).
 */
export function RoleSwitch({ now }: { now: "tradesman" | "customer" }) {
  const [busy, setBusy] = useState(false);
  const swap = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const { me } = await api<{ me: MeDTO }>("/api/account/switch", { body: {} });
      // A full page load: the other view is a different app, for a different account.
      leaveFor(me.home);
    } catch (error) {
      toast.error(errorMessage(error));
      setBusy(false);
    }
  };
  const side = (kind: "tradesman" | "customer", label: string, Icon: typeof House) => (
    <button
      type="button"
      aria-pressed={now === kind}
      disabled={busy}
      onClick={() => now !== kind && void swap()}
      className={cn("flex h-8 items-center gap-1.5 rounded-full px-3 text-[12.5px] font-semibold transition-colors", now === kind ? "bg-zinc-900 text-white" : "text-zinc-600 hover:text-zinc-900")}
      data-testid={`switch-${kind}`}
    >
      <Icon className="size-3.5" />
      {label}
    </button>
  );
  return (
    <div className="pointer-events-none fixed inset-x-0 top-2 z-40 flex justify-center" data-testid="role-switch">
      <div className="glass pointer-events-auto flex rounded-full !bg-white/90 p-0.5 shadow-sm">
        {side("tradesman", "Tradesman", HardHat)}
        {side("customer", "Customer", House)}
      </div>
    </div>
  );
}
