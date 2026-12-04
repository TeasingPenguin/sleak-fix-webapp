"use client";

import { Lock, MapPin, X } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CATEGORIES } from "@/lib/categories";
import { formatDay } from "@/lib/format";
import type { PublicMapJob } from "@/lib/types";
import { MapCanvas, useMap } from "../map/map-canvas";
import { Logo } from "../ui/logo";
import { CategoryIcon } from "./category-icon";

/** The same rough circle a texted trade's page draws: wide enough to cover the real address. */
const AREA_METRES = 1200;

/** Jobs that would sit on top of each other share one pin, worked out on screen at the zoom in hand. */
type Spot = { key: string; lat: number; lng: number; jobs: PublicMapJob[] };
const TOUCHING_PX = 48;
function spotsOf(jobs: PublicMapJob[], project: (lng: number, lat: number) => { x: number; y: number }): Spot[] {
  const spots: (Spot & { x: number; y: number })[] = [];
  for (const job of jobs) {
    const at = project(job.lng, job.lat);
    const near = spots.find((spot) => Math.hypot(spot.x - at.x, spot.y - at.y) < TOUCHING_PX);
    if (near) near.jobs.push(job);
    else spots.push({ key: "", lat: job.lat, lng: job.lng, jobs: [job], x: at.x, y: at.y });
  }
  return spots.map(({ jobs: inSpot, lat, lng }) => ({ key: inSpot.map((j) => j.id).join(" "), lat, lng, jobs: inSpot }));
}

/** A round picture of the job (or its kind of work) on the map, with a count where several share it. */
function Pins({ jobs, selected, onPick }: { jobs: PublicMapJob[]; selected: PublicMapJob | null; onPick: (spot: Spot) => void }) {
  const { map } = useMap();
  const fitted = useRef(false);
  // Which pins share depends on the zoom; only a change in who shares rebuilds them.
  const [grouping, setGrouping] = useState("");
  useEffect(() => {
    let frame = 0;
    const regroup = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => setGrouping(spotsOf(jobs, (lng, lat) => map.project(lng, lat)).map((spot) => spot.key).join("|")));
    };
    regroup();
    const off = map.on("zoom", regroup);
    return () => {
      off();
      cancelAnimationFrame(frame);
    };
  }, [map, jobs]);
  const spots = useMemo(() => {
    const byId = new Map(jobs.map((job) => [job.id, job]));
    return grouping
      .split("|")
      .filter(Boolean)
      .map((key) => {
        const inSpot = key.split(" ").map((id) => byId.get(id)).filter((j): j is PublicMapJob => Boolean(j));
        return { key, lat: inSpot.reduce((a, j) => a + j.lat, 0) / inSpot.length, lng: inSpot.reduce((a, j) => a + j.lng, 0) / inSpot.length, jobs: inSpot };
      })
      .filter((spot) => spot.jobs.length > 0);
  }, [grouping, jobs]);

  useEffect(() => {
    const handles = spots.map((spot) => {
      const first = spot.jobs[0];
      const element = document.createElement("button");
      element.type = "button";
      element.setAttribute("aria-label", spot.jobs.length === 1 ? `${first.title}, ${first.town}` : `${spot.jobs.length} jobs near ${first.town}`);
      element.dataset.testid = "public-pin";
      element.dataset.jobs = spot.jobs.map((j) => j.id).join(" ");
      element.className = "relative grid size-11 place-items-center rounded-full bg-white shadow-md ring-2 ring-white";
      const thumb = spot.jobs.flatMap((j) => j.media).find((m) => m.thumbUrl)?.thumbUrl;
      if (thumb) {
        const img = document.createElement("img");
        img.src = thumb;
        img.alt = "";
        img.className = "size-full rounded-full object-cover";
        element.appendChild(img);
      } else {
        element.textContent = CATEGORIES[first.category].short.slice(0, 2);
        element.className += " text-[12px] font-semibold text-zinc-700";
      }
      if (spot.jobs.length > 1) {
        const count = document.createElement("span");
        count.textContent = String(spot.jobs.length);
        count.className = "absolute -right-1 -top-1 grid min-w-5 h-5 place-items-center rounded-full bg-zinc-900 px-1 text-[11px] font-bold text-white ring-2 ring-white";
        element.appendChild(count);
      }
      element.addEventListener("click", (event) => {
        event.stopPropagation();
        onPick(spot);
      });
      const marker = map.addMarker({ element, anchor: "center", offsetY: 0, draggable: false });
      marker.setLngLat(spot.lng, spot.lat);
      return marker;
    });
    if (!fitted.current && jobs.length > 0) {
      fitted.current = true;
      const lngs = jobs.map((j) => j.lng);
      const lats = jobs.map((j) => j.lat);
      map.fitBounds(
        [
          [Math.min(...lngs) - 0.05, Math.min(...lats) - 0.05],
          [Math.max(...lngs) + 0.05, Math.max(...lats) + 0.05],
        ],
        { padding: { top: 90, right: 40, bottom: 60, left: 40 }, maxZoom: 11, duration: 0 },
      );
    }
    return () => handles.forEach((h) => h.remove());
  }, [map, spots, jobs, onPick]);

  useEffect(() => {
    const job = selected;
    map.setArea(job ? { lat: job.lat, lng: job.lng, radiusMetres: AREA_METRES } : null);
    if (job) map.easeTo({ center: [job.lng, job.lat], zoom: Math.max(map.getZoom(), 12), duration: 600 });
  }, [map, selected]);
  return null;
}

/** One job, as anyone may see it: what's wanted, roughly where, and its pictures. Videos stay locked. */
function JobCard({ job, onClose, onBack }: { job: PublicMapJob; onClose: () => void; onBack?: () => void }) {
  return (
    <div className="scroll-slim relative max-h-[60dvh] overflow-y-auto rounded-3xl bg-white p-5 shadow-xl ring-1 ring-zinc-200 sm:max-h-[calc(100dvh-7rem)]" data-testid="public-card">
      <button type="button" onClick={onClose} aria-label="Close" className="absolute right-3 top-3 grid size-9 place-items-center rounded-full bg-zinc-100 text-zinc-600 hover:bg-zinc-200">
        <X className="size-4" />
      </button>
      {onBack && (
        <button type="button" onClick={onBack} className="mb-2 text-[13px] font-medium text-sky-700 hover:underline" data-testid="public-back">
          ← All jobs here
        </button>
      )}
      <p className="flex items-center gap-1.5 pr-10 text-[12.5px] font-medium text-zinc-500">
        <CategoryIcon category={job.category} className="size-4" />
        {CATEGORIES[job.category].label} · posted {formatDay(job.postedAt)}
      </p>
      <h2 className="mt-1 pr-10 text-[18px] font-semibold leading-snug tracking-tight text-zinc-900">{job.title}</h2>
      <p className="mt-1 flex items-center gap-1.5 text-[13.5px] text-zinc-600">
        <MapPin className="size-4 shrink-0" />
        {job.town ? `Somewhere in the shaded area, near ${job.town}` : "Somewhere in the shaded area"}
      </p>
      {job.blurb && <p className="mt-3 text-[14px] leading-relaxed text-zinc-800">{job.blurb}</p>}
      {job.media.length > 0 && (
        <div className="mt-4 grid grid-cols-2 gap-2" data-testid="public-card-media">
          {job.media.map((item, index) =>
            item.kind === "image" ? (
              <a key={item.id} href={item.url} target="_blank" rel="noreferrer" className="block">
                {/* eslint-disable-next-line @next/next/no-img-element -- served by our own route, which checks the job is public */}
                <img src={item.thumbUrl} alt={`Photo ${index + 1} of the job`} loading="lazy" className="aspect-[4/3] w-full rounded-xl bg-zinc-200 object-cover" />
              </a>
            ) : (
              <div key={item.id} className="relative aspect-[4/3] overflow-hidden rounded-xl bg-zinc-800" data-testid="public-video">
                {item.thumbUrl && (
                  // eslint-disable-next-line @next/next/no-img-element -- the poster frame only; the video itself is never sent
                  <img src={item.thumbUrl} alt="" loading="lazy" className="size-full object-cover opacity-60" />
                )}
                <span className="absolute inset-0 flex flex-col items-center justify-center gap-1 p-2 text-center text-[12px] font-medium leading-snug text-white">
                  <Lock className="size-5" />
                  Video playback available with an account
                </span>
              </div>
            ),
          )}
        </div>
      )}
      <Link href="/" className="mt-4 flex h-11 items-center justify-center rounded-xl bg-zinc-900 text-[14.5px] font-medium text-white hover:bg-zinc-800" data-testid="public-card-join">
        Register or log in to see more
      </Link>
    </div>
  );
}

/**
 * The public map, from the home page, for anybody: open jobs as thumbnails on
 * the map, each opening a small preview. A taste of what an account shows.
 */
export function PublicMapPage({ jobs }: { jobs: PublicMapJob[] }) {
  const [spot, setSpot] = useState<Spot | null>(null);
  const [jobId, setJobId] = useState<string | null>(null);
  const job = spot?.jobs.find((j) => j.id === jobId) ?? null;
  const onPick = useCallback((picked: Spot) => {
    setSpot(picked);
    setJobId(picked.jobs.length === 1 ? picked.jobs[0].id : null);
  }, []);
  const close = () => {
    setSpot(null);
    setJobId(null);
  };
  return (
    <main className="relative h-dvh overflow-hidden bg-map" data-testid="public-map">
      <MapCanvas className="absolute inset-0">
        <Pins jobs={jobs} selected={job ?? (spot ? spot.jobs[0] : null)} onPick={onPick} />
      </MapCanvas>
      <header className="pointer-events-none absolute inset-x-0 top-0 z-10 flex items-center gap-3 p-3">
        <Link href="/" className="glass pointer-events-auto flex h-11 items-center rounded-2xl !bg-white/90 px-3 shadow-sm">
          <Logo />
        </Link>
        <p className="glass pointer-events-auto hidden min-w-0 truncate rounded-2xl !bg-white/90 px-3 py-2.5 text-[13px] text-zinc-700 shadow-sm sm:block">
          {jobs.length === 0 ? "No open jobs to show right now." : `${jobs.length} open ${jobs.length === 1 ? "job" : "jobs"}. Tap one for a preview.`}
        </p>
        <Link href="/" className="pointer-events-auto ml-auto flex h-11 items-center rounded-2xl bg-brand-500 px-4 text-[14px] font-semibold text-brand-950 shadow-sm hover:bg-brand-400" data-testid="public-map-join">
          Register or log in
        </Link>
      </header>
      {spot && (
        <div className="absolute inset-x-3 bottom-3 z-10 sm:inset-x-auto sm:bottom-auto sm:left-3 sm:top-[4.5rem] sm:w-[380px]">
          {job ? (
            <JobCard job={job} onClose={close} onBack={spot.jobs.length > 1 ? () => setJobId(null) : undefined} />
          ) : (
            <div className="scroll-slim relative max-h-[60dvh] overflow-y-auto rounded-3xl bg-white p-5 shadow-xl ring-1 ring-zinc-200" data-testid="public-spot">
              <button type="button" onClick={close} aria-label="Close" className="absolute right-3 top-3 grid size-9 place-items-center rounded-full bg-zinc-100 text-zinc-600 hover:bg-zinc-200">
                <X className="size-4" />
              </button>
              <h2 className="pr-10 text-[16px] font-semibold text-zinc-900">
                {spot.jobs.length} jobs near {spot.jobs[0].town || "here"}
              </h2>
              <ul className="mt-3 space-y-2">
                {spot.jobs.map((item) => {
                  const thumb = item.media.find((m) => m.thumbUrl)?.thumbUrl;
                  return (
                    <li key={item.id}>
                      <button type="button" onClick={() => setJobId(item.id)} className="flex w-full items-center gap-3 rounded-2xl p-2 text-left ring-1 ring-inset ring-zinc-200 hover:bg-zinc-50" data-testid="public-spot-job" data-job={item.id}>
                        <span className="grid size-12 shrink-0 place-items-center overflow-hidden rounded-xl bg-zinc-100">
                          {thumb ? (
                            // eslint-disable-next-line @next/next/no-img-element -- served by our own route, which checks the job is public
                            <img src={thumb} alt="" className="size-full object-cover" />
                          ) : (
                            <CategoryIcon category={item.category} className="size-5 text-zinc-500" />
                          )}
                        </span>
                        <span className="min-w-0">
                          <span className="block truncate text-[14px] font-semibold text-zinc-900">{item.title}</span>
                          <span className="block text-[12.5px] text-zinc-500">{CATEGORIES[item.category].label}</span>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </div>
      )}
    </main>
  );
}
