"use client";

import { useEffect } from "react";
import { UK_OVERVIEW } from "@/components/map/engine";
import { MapCanvas, useMap } from "@/components/map/map-canvas";
import { MapMarker } from "@/components/map/map-marker";
import { useLatest } from "@/lib/client/hooks";
import { cn } from "@/lib/cn";
import { UK_BOUNDS } from "@/lib/schemas";

type Point = { lng: number; lat: number };

const inUk = (p: Point) => p.lat >= UK_BOUNDS.minLat && p.lat <= UK_BOUNDS.maxLat && p.lng >= UK_BOUNDS.minLng && p.lng <= UK_BOUNDS.maxLng;

function Layer({ value, onChange }: { value: Point | null; onChange: (point: Point) => void }) {
  const { map } = useMap();
  const change = useLatest(onChange);
  const lng = value?.lng;
  const lat = value?.lat;

  // Follow the pin when the postcode changes it from outside.
  useEffect(() => {
    if (lng == null || lat == null) return;
    map.easeTo({ center: [lng, lat], zoom: Math.max(map.getZoom(), 15), duration: 700 });
  }, [map, lng, lat]);

  useEffect(
    () =>
      map.on("click", (event) => {
        if ((event.target as Element | null)?.closest?.(".maplibregl-marker")) return;
        if (inUk(event.lngLat)) change.current(event.lngLat);
      }),
    [map, change],
  );

  if (!value) return null;
  return (
    <MapMarker lng={value.lng} lat={value.lat} draggable z={10} onDragEnd={(point) => inUk(point) && onChange(point)}>
      <span className="relative block h-11 w-9 cursor-grab active:cursor-grabbing" data-testid="location-pin">
        <span className="absolute bottom-0 left-1/2 h-2 w-4 -translate-x-1/2 translate-y-1/2 rounded-full bg-zinc-900/25 blur-[2px]" />
        <svg viewBox="0 0 28 36" className="size-full drop-shadow-lg" aria-hidden="true">
          <path d="M14 0C6.3 0 0 6.2 0 13.8 0 23.5 14 36 14 36s14-12.5 14-22.2C28 6.2 21.7 0 14 0Z" className="fill-brand-500" />
          <circle cx="14" cy="13.5" r="5" className="fill-white" />
        </svg>
      </span>
    </MapMarker>
  );
}

/**
 * A small map for confirming where the job is. The pin starts on the
 * postcode; drag it, or tap the map, to put it on the right house.
 */
export function LocationPicker({ value, onChange, className }: { value: Point | null; onChange: (point: Point) => void; className?: string }) {
  return (
    <div className={cn("overflow-hidden rounded-2xl ring-1 ring-inset ring-zinc-200", className)} data-testid="location-picker">
      <MapCanvas className="h-56 w-full sm:h-64" center={value ? [value.lng, value.lat] : UK_OVERVIEW.center} zoom={value ? 15 : 4.4} cooperative>
        <Layer value={value} onChange={onChange} />
      </MapCanvas>
      <p className="bg-white px-3.5 py-2.5 text-[12.5px] leading-relaxed text-zinc-600">
        {value ? "Not quite right? Drag the pin, or tap the map, to put it on the property." : "Tap the map to drop a pin where the work is."}
      </p>
    </div>
  );
}
