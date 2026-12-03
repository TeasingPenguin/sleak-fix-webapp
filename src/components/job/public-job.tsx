"use client";

import { MapPin } from "lucide-react";
import { useEffect } from "react";
import { BRAND } from "@/lib/brand";
import { CATEGORIES } from "@/lib/categories";
import type { PublicJob } from "@/lib/types";
import { MapCanvas, useMap } from "../map/map-canvas";
import { Logo } from "../ui/logo";

/** Wide enough to cover the real address: the point is moved by up to 420m, then rounded by up to about 650m. */
const AREA_METRES = 1200;

function Area({ lat, lng }: { lat: number; lng: number }) {
  const { map } = useMap();
  useEffect(() => {
    map.setArea({ lat, lng, radiusMetres: AREA_METRES });
  }, [map, lat, lng]);
  return null;
}

/** The page a texted trade opens. It shows the kind of work, a rough place and the pictures, and nothing else about the job. */
export function PublicJobPage({ job }: { job: PublicJob }) {
  return (
    <main className="min-h-dvh bg-zinc-50" data-testid="public-job">
      <div className="mx-auto max-w-2xl space-y-5 px-4 py-6">
        <Logo />
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-zinc-900">{CATEGORIES[job.category].label} job</h1>
          {job.town && (
            <p className="mt-1 flex items-center gap-1.5 text-[15px] text-zinc-600">
              <MapPin className="size-4" />
              {job.town} area
            </p>
          )}
        </div>
        <section className="rounded-2xl bg-zinc-900 p-4 text-white">
          <h2 className="text-[17px] font-semibold">Interested? Send us a price</h2>
          <p className="mt-1 text-[15px] leading-relaxed text-zinc-200">New to {BRAND.name}? Reply to the text {BRAND.company} sent you, and we&apos;ll set you up.</p>
          <p className="mt-3 text-[15px] text-zinc-200">Already have an account?</p>
          <a href="/account" className="mt-2 flex h-11 items-center justify-center rounded-xl bg-brand-500 text-[15px] font-medium text-brand-950 hover:bg-brand-400" data-testid="public-login">
            Log in to send your price
          </a>
        </section>
        <section>
          <h2 className="text-[15px] font-semibold text-zinc-900">Photos and videos</h2>
          {job.media.length === 0 && <p className="mt-2 text-sm text-zinc-600">There aren&apos;t any for this job.</p>}
          <div className="mt-2 grid gap-3 sm:grid-cols-2" data-testid="public-media">
            {job.media.map((item, index) =>
              item.kind === "video" ? (
                <video key={item.id} src={item.url} poster={item.thumbUrl ?? undefined} controls playsInline preload="metadata" className="aspect-[4/3] w-full rounded-2xl bg-black object-contain" />
              ) : (
                <a key={item.id} href={item.url} target="_blank" rel="noreferrer">
                  {/* eslint-disable-next-line @next/next/no-img-element -- served by our own route, which checks the link */}
                  <img src={item.url} alt={`Photo ${index + 1} of the job`} loading="lazy" className="aspect-[4/3] w-full rounded-2xl bg-zinc-200 object-cover" />
                </a>
              ),
            )}
          </div>
        </section>
        <section>
          <h2 className="text-[15px] font-semibold text-zinc-900">Rough location</h2>
          <p className="mt-0.5 text-sm text-zinc-600">The job is somewhere in the shaded area.</p>
          <MapCanvas center={[job.lng, job.lat]} zoom={12} cooperative className="isolate mt-2 h-72 w-full rounded-2xl ring-1 ring-zinc-200">
            <Area lat={job.lat} lng={job.lng} />
          </MapCanvas>
        </section>
      </div>
    </main>
  );
}

/** The same for a link that never existed, has run out or was turned off. */
export function PublicJobGone() {
  return (
    <main className="grid min-h-dvh place-items-center bg-zinc-50 p-6 text-center" data-testid="public-job-gone">
      <div>
        <h1 className="text-xl font-semibold text-zinc-900">This job is no longer available</h1>
        <p className="mt-1.5 text-sm text-zinc-600">It may have been taken, or the link may have run out.</p>
      </div>
    </main>
  );
}
