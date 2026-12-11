/**
 * Whether jobs with photos or videos, jobs with none, or all of them are shown (Jordan, 11 December
 * 2026). Always on screen as three boxes, never a menu, so somebody who can't see a job can see why.
 */
export const MEDIA_FILTER_IDS = ["with", "without", "all"] as const;
export type MediaFilter = (typeof MEDIA_FILTER_IDS)[number];

export const MEDIA_FILTERS: Record<MediaFilter, { label: string; empty: string }> = {
  with: { label: "With photos", empty: "No jobs with photos or videos" },
  without: { label: "No photos", empty: "No jobs without photos" },
  all: { label: "All", empty: "" },
};

export function readMediaFilter(raw: string | null): MediaFilter {
  return (MEDIA_FILTER_IDS as readonly string[]).includes(raw ?? "") ? (raw as MediaFilter) : "all";
}

export function matchesMedia(job: { media: readonly unknown[] }, filter: MediaFilter): boolean {
  if (filter === "all") return true;
  return filter === "with" ? job.media.length > 0 : job.media.length === 0;
}
