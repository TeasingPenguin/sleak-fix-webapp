import { Building2, Star, UserRound } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/cn";
import { PortfolioButton } from "./portfolio-gallery";
import { SleakReviews } from "./reviews";
import type { TrustDTO } from "@/lib/types";

const ROSETTE = "M3.85 8.62a4 4 0 0 1 4.78-4.77 4 4 0 0 1 6.74 0 4 4 0 0 1 4.78 4.78 4 4 0 0 1 0 6.74 4 4 0 0 1-4.77 4.78 4 4 0 0 1-6.75 0 4 4 0 0 1-4.78-4.77 4 4 0 0 1 0-6.76Z";

/** The tick itself: a solid blue rosette with a white tick when their ID has been checked, a hollow grey one when it hasn't. */
export function IdTick({ verified, className }: { verified: boolean; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={cn("size-4 shrink-0", className)} aria-hidden="true" fill={verified ? "#1d7bf2" : "none"} stroke={verified ? "#1d7bf2" : "#a1a1aa"} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d={ROSETTE} />
      {verified && <path d="m9 12 2 2 4-4" stroke="#ffffff" strokeWidth="2.4" fill="none" />}
    </svg>
  );
}

/** Purple, for the biometric check: a shield, filled with a white tick once Stripe has matched their ID to a live selfie, and only outlined before. */
export function BioTick({ verified, className }: { verified: boolean; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={cn("size-4 shrink-0", className)} aria-hidden="true" fill={verified ? "#7c3aed" : "none"} stroke="#7c3aed" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 2.5 4.5 5.5v6c0 4.6 3.1 8.4 7.5 10 4.4-1.6 7.5-5.4 7.5-10v-6L12 2.5Z" />
      <path d="m8.8 12 2.2 2.2 4.2-4.4" stroke={verified ? "#ffffff" : "#7c3aed"} strokeWidth="2.3" fill="none" />
    </svg>
  );
}

/** The purple tick with its words. */
export function BioBadge({ verified, className }: { verified: boolean; className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-1 whitespace-nowrap text-[12.5px] font-medium", verified ? "text-[#6d28d9]" : "text-[#7c3aed]/70", className)} data-testid="bio-badge" data-verified={verified}>
      <BioTick verified={verified} />
      {verified ? "Biometric ID verified" : "Biometric ID not verified"}
    </span>
  );
}

/** The tick with its words: "ID verified" in blue, or "ID not verified" in grey. */
export function IdBadge({ verified, className }: { verified: boolean; className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-1 whitespace-nowrap text-[12.5px] font-medium", verified ? "text-[#1565d8]" : "text-zinc-400", className)} data-testid="id-badge" data-verified={verified}>
      <IdTick verified={verified} />
      {verified ? "ID verified" : "ID not verified"}
    </span>
  );
}

/**
 * The tick for public liability insurance that has been checked and is still
 * running: the same rosette as the ID tick, in red, so the two read as a pair
 * and can't be mistaken for each other.
 */
export function InsuredTick({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={cn("size-4 shrink-0", className)} aria-hidden="true" fill="#dc2626" stroke="#dc2626" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d={ROSETTE} />
      <path d="m9 12 2 2 4-4" stroke="#ffffff" strokeWidth="2.4" fill="none" />
    </svg>
  );
}

/** How much a policy covers, said shortly: `2000000` → `£2m`, `500000` → `£500k`. */
export function coverWords(pounds: number): string {
  if (pounds >= 1_000_000) return `£${Number((pounds / 1_000_000).toFixed(1))}m`;
  if (pounds >= 1_000) return `£${Number((pounds / 1_000).toFixed(0))}k`;
  return `£${pounds}`;
}

/**
 * A tradesman's photo in a circle, or a plain figure when they haven't added
 * one. `soft` says the picture is the blurred copy (it arrives blurred: there
 * is nothing here to undo), which is what a customer has until they accept.
 */
export function Face({ url, soft = false, className }: { url: string | null; soft?: boolean; className?: string }) {
  return (
    <span className={cn("grid size-10 shrink-0 place-items-center overflow-hidden rounded-full bg-zinc-100 text-zinc-400 ring-1 ring-inset ring-zinc-900/10", className)} data-testid="face" data-photo={Boolean(url)} data-soft={Boolean(url) && soft}>
      {/* eslint-disable-next-line @next/next/no-img-element -- a small private photo behind a sign-in: nothing for the image optimiser to do */}
      {url ? <img src={url} alt="" className={cn("size-full object-cover", soft && "scale-110")} loading="lazy" decoding="async" /> : <UserRound className="size-1/2" />}
    </span>
  );
}

/**
 * A name a customer isn't told yet: its first letter, and a smudge where the
 * rest would be. The smudge is drawn, not written. The rest of the name was
 * never sent, and the smudge is the same width whoever it stands for.
 */
export function HiddenName({ initial, className }: { initial: string; className?: string }) {
  return (
    <span className={cn("relative inline-flex items-center gap-1", className)} data-testid="hidden-name" title="You'll see who this is once you accept their price">
      <span className="sr-only">Name hidden until you accept{initial ? `. It starts with ${initial}` : ""}</span>
      <span aria-hidden="true" className="text-[14px] font-semibold leading-none text-zinc-900">
        {initial}
      </span>
      <span aria-hidden="true" className="relative block h-[11px] w-[68px] overflow-hidden rounded-full">
        <span className="absolute inset-0 bg-[linear-gradient(90deg,#52525b_0%,#a1a1aa_22%,#71717a_41%,#d4d4d8_58%,#71717a_76%,#a1a1aa_100%)] opacity-60 blur-[3px]" />
      </span>
    </span>
  );
}

type ReviewKind = "google" | "facebook" | "yell";
const REVIEWS_ON: Record<ReviewKind, string> = { google: "Google", facebook: "Facebook", yell: "Yell" };

/** A small round letter standing for where some reviews are from. */
function Mark({ kind }: { kind: ReviewKind }) {
  if (kind === "yell") {
    return (
      <span className="grid size-[18px] shrink-0 place-items-center rounded-full bg-[#ffd400] text-[11.5px] font-bold leading-none text-zinc-900" aria-hidden="true">
        Y
      </span>
    );
  }
  return kind === "google" ? (
    <span className="grid size-[18px] shrink-0 place-items-center rounded-full bg-white text-[11.5px] font-bold leading-none text-[#4285f4] ring-1 ring-inset ring-zinc-200" aria-hidden="true">
      G
    </span>
  ) : (
    <span className="grid size-[18px] shrink-0 place-items-center rounded-full bg-[#1877f2] text-[12px] font-bold leading-none text-white" aria-hidden="true">
      f
    </span>
  );
}

function Chip({ children, label, testId }: { children: ReactNode; label: string; testId: string }) {
  return (
    <span className="inline-flex h-7 items-center gap-1.5 whitespace-nowrap rounded-full bg-zinc-100 pl-1.5 pr-2.5 text-[12.5px] font-medium text-zinc-800" title={label} data-testid={testId}>
      <span className="sr-only">{label}</span>
      <span aria-hidden="true" className="inline-flex items-center gap-1.5">
        {children}
      </span>
    </span>
  );
}

function reviewsIn(words: string, stat: { rating: number | null; reviews: number | null }): string {
  const stars = stat.rating === null ? "" : `${stat.rating.toFixed(1)} stars`;
  const count = stat.reviews === null ? "" : `${stat.reviews} ${stat.reviews === 1 ? "review" : "reviews"}`;
  return `${words}: ${[stars, count].filter(Boolean).join(" from ")}`;
}

function Reviews({ kind, stat }: { kind: ReviewKind; stat: { rating: number | null; reviews: number | null } }) {
  return (
    <Chip label={reviewsIn(REVIEWS_ON[kind], stat)} testId={`trust-${kind}`}>
      <Mark kind={kind} />
      {stat.rating !== null && (
        <span className="inline-flex items-center gap-0.5 tabular-nums">
          <Star className="size-3 fill-amber-400 text-amber-400" />
          {stat.rating.toFixed(1)}
        </span>
      )}
      {stat.reviews !== null && <span className="tabular-nums text-zinc-500">{stat.rating === null ? `${stat.reviews} ${stat.reviews === 1 ? "review" : "reviews"}` : `(${stat.reviews})`}</span>}
    </Chip>
  );
}

const yearsWords = (years: number) => (years < 1 ? "under a year" : years === 1 ? "1 year" : `${years} years`);

/** Whether there is anything at all to show: no photo, no tick and no figures means a new tradesman with an empty profile. */
export function hasTrust(trust: TrustDTO): boolean {
  return Boolean(trust.photoUrl || trust.idVerified || trust.bioVerified || trust.insured || trust.google || trust.facebook || trust.yell || trust.companyYears !== null || trust.portfolio.length > 0 || trust.sleak !== null);
}

/**
 * What a customer can go on about whoever a price is from: their face, the ID
 * tick, and up to four figures. Before a price is accepted the face is
 * blurred and the name is one letter, so two prices can be weighed against
 * each other without saying whose they are.
 */
export function TrustRow({ trust, className, name }: { trust: TrustDTO; className?: string; /** Their business name, for the one place it is known: the tradesman a customer has been matched with. */ name?: string }) {
  return (
    <div className={cn("flex items-center gap-3", className)} data-testid="trust">
      <Face url={trust.photoUrl} soft={trust.photoSoft} />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          {/* Their name once the job is theirs; before that, its first letter and nothing else. */}
          {name ? <span className="truncate text-[14px] font-semibold text-zinc-900">{name}</span> : trust.initial ? <HiddenName initial={trust.initial} /> : null}
          <IdBadge verified={trust.idVerified} />
          {/* Shown to a customer only once it has passed: an empty one beside every new tradesman would say nothing useful. */}
          {trust.bioVerified && <BioBadge verified />}
        </div>
        {(trust.sleak || trust.insured || trust.google || trust.facebook || trust.yell || trust.companyYears !== null) && (
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            <SleakReviews summary={trust.sleak} url={trust.reviewsUrl} />
            {trust.insured && (
              <Chip label={`Public liability insurance, checked${trust.insured.coverPounds ? `. Covered for ${coverWords(trust.insured.coverPounds)}` : ""}`} testId="trust-insured">
                <InsuredTick className="size-[18px]" />
                Public liability
                {trust.insured.coverPounds ? <span className="tabular-nums text-zinc-500">{coverWords(trust.insured.coverPounds)}</span> : null}
              </Chip>
            )}
            {trust.google && <Reviews kind="google" stat={trust.google} />}
            {trust.facebook && <Reviews kind="facebook" stat={trust.facebook} />}
            {trust.yell && <Reviews kind="yell" stat={trust.yell} />}
            {trust.companyYears !== null && (
              <Chip label={`A registered company for ${yearsWords(trust.companyYears)}`} testId="trust-company">
                <Building2 className="ml-0.5 size-3.5 text-zinc-500" />
                Ltd · {yearsWords(trust.companyYears)}
              </Chip>
            )}
          </div>
        )}
        <PortfolioButton photos={trust.portfolio} initial={name ?? trust.initial} />
      </div>
    </div>
  );
}
