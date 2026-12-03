import { Clock, Images, MapPin, Navigation, Video } from "lucide-react";
import { categoryOf, JOB_STATUSES, TIMEFRAMES, type JobStatus } from "@/lib/categories";
import { cn } from "@/lib/cn";
import { formatMiles, timeAgo } from "@/lib/format";
import type { JobDTO } from "@/lib/types";
import { Badge, type BadgeTone } from "../ui/badge";
import { CategoryIcon } from "./category-icon";
import { roleLine, type Tone } from "./describe";

/** The trade a job belongs to, as a coloured chip. */
export function CategoryChip({ job, short = false, className }: { job: Pick<JobDTO, "category">; short?: boolean; className?: string }) {
  const c = categoryOf(job.category);
  return (
    <span
      className={cn("inline-flex h-[22px] shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2 text-[11.5px] font-medium leading-none", className)}
      style={{ backgroundColor: c.tint, color: c.color }}
    >
      <CategoryIcon category={job.category} className="size-3" />
      {short ? c.short : c.label}
    </span>
  );
}

export function TimeframeChip({ job }: { job: Pick<JobDTO, "timeframe"> }) {
  const t = TIMEFRAMES[job.timeframe];
  if (job.timeframe === "emergency") {
    return (
      <Badge tone="red">
        <span className="size-1.5 rounded-full bg-red-500" />
        {t.label}
      </Badge>
    );
  }
  return (
    <Badge tone="neutral">
      <Clock className="size-3" />
      {t.label}
    </Badge>
  );
}

const STATUS_TONE: Record<JobStatus, BadgeTone> = { open: "green", paused: "amber", awarded: "brand", in_progress: "indigo", completed: "blue", archived: "neutral" };

export function StatusChip({ status }: { status: JobStatus }) {
  return <Badge tone={STATUS_TONE[status]}>{JOB_STATUSES[status].label}</Badge>;
}

/** "Chorlton, Manchester · 3h ago", plus the distance for a tradesman who has a base set. */
export function WhereWhen({ job, now, className }: { job: JobDTO; now: number; className?: string }) {
  return (
    <span className={cn("flex min-w-0 items-center gap-1 text-[12.5px] text-zinc-500", className)}>
      <MapPin className="size-3.5 shrink-0" />
      <span className="truncate">{job.areaLabel || job.town || job.outcode}</span>
      {job.role === "tradesman" && job.distanceMiles != null && (
        <>
          <span aria-hidden="true">·</span>
          <Navigation className="size-3 shrink-0" />
          <span className="shrink-0">{formatMiles(job.distanceMiles)}</span>
        </>
      )}
      <span aria-hidden="true">·</span>
      <span className="shrink-0">{timeAgo(job.createdAt, now)}</span>
    </span>
  );
}

const LINE_TONE: Record<Tone, string> = {
  neutral: "text-zinc-500",
  brand: "text-brand-700",
  green: "text-emerald-700",
  amber: "text-amber-700",
};

/** Where the job stands for whoever is looking: prices in, your price, matched and so on. */
export function RoleLine({ job, className }: { job: JobDTO; className?: string }) {
  const line = roleLine(job);
  return <span className={cn("text-[12.5px] font-medium", LINE_TONE[line.tone], className)}>{line.text}</span>;
}

/** "3 photos · 1 video" as a compact chip for the corner of a cover image. */
export function MediaCount({ job, className }: { job: Pick<JobDTO, "media">; className?: string }) {
  const photos = job.media.filter((m) => m.kind === "image").length;
  const videos = job.media.length - photos;
  if (job.media.length < 2 && videos === 0) return null;
  return (
    <span className={cn("inline-flex items-center gap-2 rounded-full bg-black/55 px-2 py-1 text-[11px] font-medium text-white backdrop-blur-sm", className)}>
      {photos > 0 && (
        <span className="inline-flex items-center gap-1">
          <Images className="size-3" />
          {photos}
        </span>
      )}
      {videos > 0 && (
        <span className="inline-flex items-center gap-1">
          <Video className="size-3" />
          {videos}
        </span>
      )}
    </span>
  );
}
