"use client";

import type { TradesmanDTO } from "@/lib/types";
import { ProfilePanel } from "../trade/profile-panel";
import { Dialog, DialogHeader } from "../ui/dialog";
import { TradeChecks } from "./trade-checks";

/**
 * One tradesman's profile, as the admin works on it: the same panel the
 * tradesman has in their account, plus the three things only the admin can do
 * (give the ID tick, confirm a link is really theirs, type figures in).
 */
export function ProfileDialog({ tradesman, onClose, refresh, onReviewId }: { tradesman: TradesmanDTO | null; onClose: () => void; refresh: () => unknown; /** Opens what they have sent to have their ID checked. */ onReviewId?: (tradesmanId: string, start?: "look" | "send_back") => void }) {
  return (
    <Dialog open={tradesman !== null} onOpenChange={(open) => !open && onClose()} title="Profile and ID" className="sm:max-w-xl">
      {tradesman && (
        <div className="flex min-h-0 flex-1 flex-col" data-testid="profile-dialog">
          <DialogHeader title={tradesman.businessName || tradesman.name} subtitle="Their photo, their ID tick, and what a customer judges them by" />
          <div className="scroll-slim min-h-0 flex-1 overflow-y-auto overscroll-contain bg-zinc-50/60 p-4 pb-safe sm:p-5">
            <TradeChecks tradesman={tradesman} refresh={refresh} onReviewId={onReviewId} className="mb-3" />
            <ProfilePanel key={tradesman.id} base={`/api/t/${tradesman.urlKey}`} tradesmanId={tradesman.id} onChanged={refresh} onReviewId={onReviewId ? () => onReviewId(tradesman.id) : undefined} />
          </div>
        </div>
      )}
    </Dialog>
  );
}
