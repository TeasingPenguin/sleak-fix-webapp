import { CalendarDays, Hourglass, Package, Receipt } from "lucide-react";
import type { ReactNode } from "react";
import { VAT_MODES } from "@/lib/categories";
import { cn } from "@/lib/cn";
import { formatIsoDay } from "@/lib/format";
import type { QuoteDTO } from "@/lib/types";

function Bit({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className="text-zinc-400">{icon}</span>
      {children}
    </span>
  );
}

/** The small print of a price: VAT, materials, when they can start and how long it takes. */
export function QuoteTerms({ quote, className }: { quote: QuoteDTO; className?: string }) {
  return (
    <div className={cn("flex flex-wrap gap-x-4 gap-y-1.5 text-[12.5px] text-zinc-600", className)}>
      <Bit icon={<Receipt className="size-3.5" />}>{VAT_MODES[quote.vatMode].label}</Bit>
      <Bit icon={<Package className="size-3.5" />}>{quote.includesMaterials ? "Materials included" : "Materials extra"}</Bit>
      {quote.startDate && <Bit icon={<CalendarDays className="size-3.5" />}>Can start {formatIsoDay(quote.startDate)}</Bit>}
      {quote.durationText && <Bit icon={<Hourglass className="size-3.5" />}>{quote.durationText}</Bit>}
    </div>
  );
}
