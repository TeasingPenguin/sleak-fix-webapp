"use client";

import useSWR from "swr";
import type { Feed } from "@/lib/types";
import { api, ApiFailure } from "./api";

/** How often an open map checks for new jobs and prices. */
const REFRESH_MS = 5000;

/**
 * The jobs this viewer can see, kept fresh. `base` is the API prefix that
 * authorises them (`/api/admin`, `/api/t/<key>`, `/api/c/<token>`), so
 * switching viewer is just switching `base`.
 *
 * Polling pauses while the tab is hidden and resumes, with an immediate
 * refresh, when it comes back.
 */
export function useFeed<F extends Feed>(base: string | null, fallback?: F) {
  const swr = useSWR<F, ApiFailure>(base ? `${base}/feed` : null, (url: string) => api<F>(url), {
    fallbackData: fallback,
    refreshInterval: REFRESH_MS,
    revalidateOnFocus: true,
    revalidateOnMount: true,
    keepPreviousData: false,
    dedupingInterval: 1000,
    shouldRetryOnError: (error) => !(error instanceof ApiFailure) || (error.status !== 401 && error.status !== 403 && error.status !== 404),
    errorRetryInterval: 4000,
  });
  return { feed: swr.data, error: swr.error, loading: swr.isLoading, refresh: () => swr.mutate() };
}
