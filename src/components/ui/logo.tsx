import { BRAND } from "@/lib/brand";
import { cn } from "@/lib/cn";

/** The Sleak mark: a house with a spanner across it. */
export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={cn("size-8", className)} aria-hidden="true">
      <rect width="32" height="32" rx="9" className="fill-zinc-900" />
      <path d="M16 6.2 25.6 14.4H23.2v8.9a1.2 1.2 0 0 1-1.2 1.2H10a1.2 1.2 0 0 1-1.2-1.2v-8.9H6.4L16 6.2Z" className="fill-white" />
      <g transform="rotate(-45 16 18.2)" className="fill-brand-500">
        <rect x="14.9" y="16.8" width="2.2" height="7.2" rx="1.1" />
        <path d="M13.1 15a2.9 2.9 0 0 1 1.9-2.72v2.36h2v-2.36A2.9 2.9 0 0 1 17.1 17.6h-2.2A2.9 2.9 0 0 1 13.1 15Z" />
      </g>
    </svg>
  );
}

export function Logo({ className, compact = false }: { className?: string; compact?: boolean }) {
  return (
    <span className={cn("inline-flex items-center gap-2.5", className)}>
      <LogoMark />
      {!compact && (
        <span className="text-[17px] font-semibold leading-none tracking-tight text-zinc-900">
          {BRAND.name.split(" ")[0]}
          <span className="text-brand-600"> {BRAND.name.split(" ").slice(1).join(" ")}</span>
        </span>
      )}
    </span>
  );
}
