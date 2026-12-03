import { Check, X } from "lucide-react";
import { cn } from "@/lib/cn";
import { hasScope, type Scope } from "@/lib/scope";

/** One side's two lists: what's included and what isn't, in their own words. Nothing at all where neither was filled in. */
export function ScopeLists({ scope, included, excluded, className, testId }: { scope: Scope; included: string; excluded: string; className?: string; testId?: string }) {
  if (!hasScope(scope)) return null;
  return (
    <div className={cn("space-y-2", className)} data-testid={testId}>
      {[
        { title: included, text: scope.included, yes: true },
        { title: excluded, text: scope.excluded, yes: false },
      ].map(({ title, text, yes }) => (
        <div key={title} className={cn("rounded-xl px-3 py-2.5 ring-1 ring-inset", yes ? "bg-emerald-50/70 ring-emerald-200" : "bg-red-50/60 ring-red-200")}>
          <p className={cn("flex items-center gap-1.5 text-[12px] font-semibold", yes ? "text-emerald-900" : "text-red-900")}>
            {yes ? <Check className="size-3.5 shrink-0" /> : <X className="size-3.5 shrink-0" />}
            {title}
          </p>
          <p className={cn("mt-1 whitespace-pre-line break-words text-[13px] leading-relaxed", text ? "text-zinc-800" : "text-zinc-500")}>{text || "Nothing listed"}</p>
        </div>
      ))}
    </div>
  );
}
