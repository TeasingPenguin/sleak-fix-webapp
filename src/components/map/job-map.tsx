"use client";

import { AnimatePresence } from "motion/react";
import { useEffect, useImperativeHandle, useMemo, useRef, useState, type ReactNode, type Ref } from "react";
import { cn } from "@/lib/cn";
import { useEscape, useLatest } from "@/lib/client/hooks";
import type { JobDTO } from "@/lib/types";
import { ClusterHoverCard, HoverCard, PopupCard, StackChooser, type Placement } from "./cards";
import { boundsOf, isFinalStack, layoutPins, MAX_MAP_ZOOM, zoomToReveal, type JobPinItem, type StackItem } from "./clusters";
import { UK_OVERVIEW, type MapEngine } from "./engine";
import { ClusterPin, JobPin, PIN_HEIGHT } from "./job-pin";
import { MapCanvas, useMap } from "./map-canvas";
import { MapMarker } from "./map-marker";

/** How much of each edge of the map is covered by floating UI, in pixels. */
export type MapInsets = { top: number; right: number; bottom: number; left: number };

export type JobMapHandle = {
  /** Frames every job currently on the map. */
  fitAll: () => void;
  zoomBy: (delta: number) => void;
  flyTo: (lng: number, lat: number, zoom?: number) => void;
};

export type JobMapProps = {
  jobs: JobDTO[];
  now: number;
  selectedId: string | null;
  hoveredId: string | null;
  onSelect: (id: string | null) => void;
  onHover: (id: string | null) => void;
  onOpen: (id: string) => void;
  /** A button of the viewer's own, beside the one that opens a job. */
  jobAction?: (job: JobDTO) => ReactNode;
  insets: MapInsets;
  /** Show the bubble attached to the pin. Off on phones, where a docked card is used instead. */
  anchoredPopup: boolean;
  /** Whether the device has a mouse: hover previews are pointless on touch. */
  canHover: boolean;
  /** Changes when the set of jobs is a different one altogether (another viewer); the camera re-frames. */
  frameKey: string;
  /** When set, the next click on the map reports a location instead of selecting. */
  onPick?: ((point: { lng: number; lat: number }) => void) | null;
  /** A location to mark while the admin is placing a job. */
  draftPin?: { lng: number; lat: number } | null;
  /** Other things on the map (people, when they are what is being shown) that "show everything" should frame as well. */
  alsoFrame?: { lng: number; lat: number }[];
  className?: string;
  ref?: Ref<JobMapHandle>;
  children?: ReactNode;
};

const POPUP_WIDTH = 380;
const POPUP_HEIGHT = 400;
/** The real address is within 420m of an approximate pin; draw a little wider than that. */
const APPROX_RADIUS_M = 460;

export function JobMap({ className, children, ...props }: JobMapProps) {
  return (
    // `isolate` keeps the pins' stacking order inside the map, under the floating panels.
    <MapCanvas className={cn("isolate size-full", props.onPick && "map-picking", className)}>
      <JobLayer {...props} />
      {children}
    </MapCanvas>
  );
}

/**
 * The map's zoom, to the nearest twentieth of a level. Pins are regrouped as
 * this changes, so stacks part and re-form smoothly while zooming rather than
 * in jumps at whole levels; the rounding keeps that to a few updates a second.
 */
function useZoom(map: MapEngine): number {
  const [zoom, setZoom] = useState(() => Math.round(map.getZoom() * 20) / 20);
  useEffect(() => map.on("zoom", () => setZoom(Math.round(map.getZoom() * 20) / 20)), [map]);
  return zoom;
}

function JobLayer({
  jobs,
  now,
  selectedId,
  hoveredId,
  onSelect,
  onHover,
  onOpen,
  jobAction,
  insets,
  anchoredPopup,
  canHover,
  frameKey,
  onPick,
  draftPin,
  alsoFrame,
  ref,
}: Omit<JobMapProps, "className" | "children">) {
  const { map } = useMap();
  const zoom = useZoom(map);
  const pins = useMemo(() => layoutPins(jobs, zoom), [jobs, zoom]);

  // Remember the layout before the latest change, so pins leaving a stack can fly out from where it was.
  const layoutKey = pins.map((p) => p.key).join("|");
  const [layout, setLayout] = useState({ key: layoutKey, current: pins, previous: pins });
  if (layout.key !== layoutKey) setLayout({ key: layoutKey, current: pins, previous: layout.current });

  const [hoveredCluster, setHoveredCluster] = useState<string | null>(null);
  // The stack whose "which job?" list is open: only ever one that can't be split by zooming.
  const [chooser, setChooser] = useState<string | null>(null);
  if (chooser && selectedId) setChooser(null);
  const [introDone, setIntroDone] = useState(false);

  const latest = useLatest({ insets, onSelect, onPick, jobs, selectedId, alsoFrame, closeChooser: () => setChooser(null) });
  // Set once the person has moved the map themselves; from then on the camera is theirs.
  const touched = useRef(false);
  const hoverTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const selected = selectedId ? (jobs.find((j) => j.id === selectedId) ?? null) : null;
  const hovered = hoveredId && hoveredId !== selectedId ? (jobs.find((j) => j.id === hoveredId) ?? null) : null;
  const pinOf = (jobId: string) => pins.find((p) => (p.kind === "job" ? p.job.id === jobId : p.jobs.some((j) => j.id === jobId)));
  const hoveredPin = hovered ? pinOf(hovered.id) : undefined;
  // The selected job's bubble hangs off its own pin, or off its stack when that stack is one that
  // can never be split (jobs sharing a spot). Inside a stack that will split, it waits for the zoom.
  const selectedPin = selected ? pinOf(selected.id) : undefined;
  const selectedAnchor = selectedPin && (selectedPin.kind === "job" || isFinalStack(selectedPin)) ? selectedPin : undefined;
  const chooserPin = chooser ? pins.find((p): p is StackItem<JobDTO> => p.kind === "cluster" && p.key === chooser) : undefined;

  /* ------------------------------- camera ------------------------------- */

  const padding = (extra: number) => {
    const i = latest.current.insets;
    return { top: i.top + extra + PIN_HEIGHT, bottom: i.bottom + extra, left: i.left + extra, right: i.right + extra };
  };

  const fitTo = (targets: { lat: number; lng: number }[], duration: number) => {
    if (targets.length === 0) return;
    const i = latest.current.insets;
    if (targets.length === 1) {
      map.easeTo({ center: [targets[0].lng, targets[0].lat], zoom: 12.5, offset: [(i.left - i.right) / 2, (i.top - i.bottom) / 2], duration });
      return;
    }
    map.fitBounds(boundsOf(targets), { padding: padding(70), maxZoom: 11.5, duration });
  };

  // Pressing a map button is taking the camera just as much as dragging it is: the opening move must not undo it.
  useImperativeHandle(ref, () => ({
    fitAll: () => {
      touched.current = true;
      // Pulling back to see everything closes any open bubble, whose pin may be about to join a stack.
      latest.current.onSelect(null);
      const everything = [...latest.current.jobs, ...(latest.current.alsoFrame ?? [])];
      if (everything.length === 0) map.easeTo({ ...UK_OVERVIEW, duration: 900 });
      else fitTo(everything, 900);
    },
    zoomBy: (delta) => {
      touched.current = true;
      map.easeTo({ zoom: map.getZoom() + delta, duration: 320 });
    },
    flyTo: (lng, lat, zoom) => {
      touched.current = true;
      map.easeTo({ center: [lng, lat], zoom: zoom ?? Math.max(map.getZoom(), 12), duration: 900 });
    },
  }));

  // Frame the jobs once they arrive, and again whenever the viewer changes.
  const framed = useRef<string | null>(null);
  const hasJobs = jobs.length > 0;
  useEffect(() => {
    if (!hasJobs || framed.current === frameKey) return;
    const first = framed.current === null;
    // Give the first paint a beat so the opening move is seen rather than skipped. The key is only
    // recorded once the move starts, so an effect that is torn down first gets another go.
    const timer = setTimeout(
      () => {
        framed.current = frameKey;
        // If they have already picked a job or started moving the map, leave the camera where they put it.
        if (latest.current.selectedId || (first && touched.current)) return;
        fitTo(latest.current.jobs, first ? 1700 : 1000);
      },
      first ? 350 : 0,
    );
    const done = setTimeout(() => setIntroDone(true), first ? 1600 : 0);
    return () => {
      clearTimeout(timer);
      clearTimeout(done);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- fitTo only reads refs and the stable map
  }, [frameKey, hasJobs, map]);

  // Bring a newly selected job into clear view: unstack it if needed, and leave room for its bubble.
  useEffect(() => {
    if (!selectedId) return;
    const job = latest.current.jobs.find((j) => j.id === selectedId);
    if (!job) return;
    const i = latest.current.insets;
    const size = map.getContainer().getBoundingClientRect();
    const room = anchoredPopup ? POPUP_HEIGHT : 0;
    // How far in it has to be before its neighbours stand clear of it. Jobs sharing its exact spot
    // never will; they stay stacked with it and the bubble opens on the stack instead.
    const needed = zoomToReveal(latest.current.jobs, job.id)?.zoom ?? 0;
    // A little past that point, so it doesn't re-stack on the slightest zoom out.
    const targetZoom = Math.min(MAX_MAP_ZOOM, needed + 0.25);
    const point = map.project(job.lng, job.lat);

    if (map.getZoom() < needed) {
      // It's inside a stack: zoom in on it, placing the pin low enough for the bubble to open above.
      map.easeTo({
        center: [job.lng, job.lat],
        zoom: targetZoom,
        offset: [(i.left - i.right) / 2, (i.top - i.bottom) / 2 + room / 2.4],
        duration: 950,
      });
      return;
    }

    // Already on its own: nudge the map only as far as needed.
    const half = anchoredPopup ? POPUP_WIDTH / 2 + 12 : 40;
    const box = { left: point.x - half, right: point.x + half, top: point.y - PIN_HEIGHT - room - 16, bottom: point.y + 14 };
    let dx = 0;
    let dy = 0;
    if (box.left < i.left + 8) dx = box.left - (i.left + 8);
    else if (box.right > size.width - i.right - 8) dx = box.right - (size.width - i.right - 8);
    if (box.top < i.top + 8) dy = box.top - (i.top + 8);
    else if (box.bottom > size.height - i.bottom - 8) dy = box.bottom - (size.height - i.bottom - 8);
    if (dx === 0 && dy === 0) return;

    // Somewhere else entirely (picked from the list, say): travel there and centre it, rather than
    // dragging it to the nearest edge of the screen.
    if (Math.abs(dx) > size.width * 0.45 || Math.abs(dy) > size.height * 0.45) {
      map.flyTo({
        center: [job.lng, job.lat],
        zoom: Math.max(map.getZoom() > 12.5 ? 12.5 : map.getZoom(), targetZoom),
        offset: [(i.left - i.right) / 2, (i.top - i.bottom) / 2 + room / 2.4],
        duration: 1300,
        curve: 1.25,
      });
      return;
    }
    map.panBy(dx, dy, 420);
  }, [selectedId, anchoredPopup, map, latest]);

  /* ---------------------------- map interactions ---------------------------- */

  useEffect(
    () =>
      // Once they have dragged, pinched or wheeled the map themselves, the camera is theirs.
      map.on("movestart", (event) => {
        if (event.byUser) touched.current = true;
      }),
    [map],
  );

  useEffect(
    () =>
      map.on("click", (event) => {
        if ((event.target as Element | null)?.closest?.(".maplibregl-marker")) return;
        const pick = latest.current.onPick;
        if (pick) pick(event.lngLat);
        else {
          latest.current.closeChooser();
          latest.current.onSelect(null);
        }
      }),
    [map, latest],
  );

  // The shaded "somewhere in here" circle around an approximate pin.
  const approx = selected?.approximate ? selected : null;
  const approxLng = approx?.lng;
  const approxLat = approx?.lat;
  useEffect(() => {
    map.setArea(approxLng != null && approxLat != null ? { lng: approxLng, lat: approxLat, radiusMetres: APPROX_RADIUS_M } : null);
  }, [map, approxLng, approxLat]);

  useEffect(() => () => void (hoverTimer.current && clearTimeout(hoverTimer.current)), []);
  useEscape(Boolean(chooser), () => setChooser(null));

  const hoverJob = (id: string, hovering: boolean) => {
    if (hoverTimer.current) clearTimeout(hoverTimer.current);
    if (!hovering) {
      onHover(null);
      return;
    }
    // A short pause, so sweeping the mouse across the map doesn't flash a card for every pin it crosses.
    hoverTimer.current = setTimeout(() => onHover(id), 70);
  };

  const placementFor = (lng: number, lat: number): Placement => {
    const p = map.project(lng, lat);
    const width = map.getContainer().clientWidth;
    return {
      side: p.y - PIN_HEIGHT - insets.top < 190 ? "bottom" : "top",
      align: p.x - insets.left < 150 ? "start" : width - insets.right - p.x < 150 ? "end" : "center",
    };
  };

  /** Where a pin should fly in from: the stack it was part of a moment ago, if any. */
  const burstFor = (pin: JobPinItem<JobDTO>) => {
    const was = layout.previous.find((p) => p.kind === "cluster" && p.jobs.some((j) => j.id === pin.job.id));
    if (!was) return undefined;
    const from = map.project(was.lng, was.lat);
    const to = map.project(pin.lng, pin.lat);
    return { x: from.x - to.x, y: from.y - to.y };
  };

  /** Shifts the map, if it has to, so a card of this size above a point is clear of the panels. */
  const makeRoomAbove = (lng: number, lat: number, width: number, height: number) => {
    const i = latest.current.insets;
    const size = map.getContainer().getBoundingClientRect();
    const point = map.project(lng, lat);
    const box = { left: point.x - width / 2 - 12, right: point.x + width / 2 + 12, top: point.y - PIN_HEIGHT - height - 16, bottom: point.y + 14 };
    let dx = 0;
    let dy = 0;
    if (box.left < i.left + 8) dx = box.left - (i.left + 8);
    else if (box.right > size.width - i.right - 8) dx = box.right - (size.width - i.right - 8);
    if (box.top < i.top + 8) dy = box.top - (i.top + 8);
    else if (box.bottom > size.height - i.bottom - 8) dy = box.bottom - (size.height - i.bottom - 8);
    if (dx !== 0 || dy !== 0) map.panBy(dx, dy, 420);
  };

  const openCluster = (pin: StackItem<JobDTO>) => {
    touched.current = true;
    setHoveredCluster(null);
    onSelect(null);
    if (isFinalStack(pin)) {
      // These share a spot and no zoom will part them: offer a list to pick from instead.
      setChooser((open) => (open === pin.key ? null : pin.key));
      makeRoomAbove(pin.lng, pin.lat, 292, Math.min(340, 60 + pin.jobs.length * 58));
      return;
    }
    setChooser(null);
    // Frame its jobs, and go at least far enough in that the stack actually comes apart
    // (framing alone stops at street level, which isn't enough for next-door neighbours).
    const pad = padding(110);
    const [[west, south], [east, north]] = boundsOf(pin.jobs);
    const framed = map.zoomForBounds(
      [
        [west, south],
        [east, north],
      ],
      { padding: pad, maxZoom: 15 },
    );
    map.easeTo({
      center: [(west + east) / 2, (south + north) / 2],
      zoom: Math.max(framed ?? 0, Math.min(MAX_MAP_ZOOM, (pin.splitZoom ?? 0) + 0.2)),
      offset: [(pad.left - pad.right) / 2, (pad.top - pad.bottom) / 2],
      duration: 850,
    });
  };

  /* --------------------------------- render --------------------------------- */

  const hoverPlacement = hoveredPin && canHover ? placementFor(hoveredPin.lng, hoveredPin.lat) : null;
  const hoveredClusterPin = hoveredCluster ? pins.find((p) => p.key === hoveredCluster && p.kind === "cluster") : undefined;
  const clusterPlacement = hoveredClusterPin && canHover ? placementFor(hoveredClusterPin.lng, hoveredClusterPin.lat) : null;

  return (
    <>
      <AnimatePresence>
        {pins.map((pin, index) => {
          const delay = introDone ? 0 : 0.25 + index * 0.07;
          // Pins further south sit in front, the way overlapping things on a map are read.
          const depth = 1000 + Math.round((62 - pin.lat) * 60);
          if (pin.kind === "cluster") {
            const active = hoveredCluster === pin.key || Boolean(hovered && pin.jobs.some((j) => j.id === hovered.id));
            const final = isFinalStack(pin);
            const holdsSelected = final && (chooser === pin.key || Boolean(selected && pin.jobs.some((j) => j.id === selected.id)));
            return (
              <MapMarker key={pin.key} lng={pin.lng} lat={pin.lat} z={holdsSelected ? 6000 : active ? 5000 : depth}>
                <ClusterPin
                  jobs={pin.jobs}
                  active={active}
                  selected={holdsSelected}
                  delay={delay}
                  label={final ? `${pin.jobs.length} jobs at the same spot. Choose one.` : `${pin.jobs.length} jobs close together. Zoom in.`}
                  onHoverChange={(hovering) => setHoveredCluster(hovering ? pin.key : null)}
                  onPress={() => openCluster(pin)}
                />
              </MapMarker>
            );
          }
          const state = pin.job.id === selectedId ? "selected" : pin.job.id === hoveredId ? "hover" : "idle";
          return (
            <MapMarker key={pin.key} lng={pin.lng} lat={pin.lat} z={state === "selected" ? 6000 : state === "hover" ? 5000 : depth}>
              <JobPin
                job={pin.job}
                state={state}
                delay={delay}
                burst={burstFor(pin)}
                label={`${pin.job.title}, ${pin.job.areaLabel || pin.job.town}`}
                onHoverChange={(hovering) => hoverJob(pin.job.id, hovering)}
                onPress={() => {
                  if (hoverTimer.current) clearTimeout(hoverTimer.current);
                  onSelect(pin.job.id === selectedId ? null : pin.job.id);
                }}
              />
            </MapMarker>
          );
        })}
      </AnimatePresence>

      <AnimatePresence>
        {hovered && hoveredPin?.kind === "job" && hoverPlacement && (
          <MapMarker
            key={`hover:${hovered.id}:${hoverPlacement.side}`}
            lng={hovered.lng}
            lat={hovered.lat}
            anchor="center"
            offsetY={hoverPlacement.side === "top" ? -(PIN_HEIGHT + 16) : 12}
            z={9000}
            interactive={false}
          >
            <HoverCard job={hovered} now={now} placement={hoverPlacement} />
          </MapMarker>
        )}
        {hoveredClusterPin?.kind === "cluster" && clusterPlacement && chooser !== hoveredClusterPin.key && (
          <MapMarker
            key={`hover:${hoveredClusterPin.key}:${clusterPlacement.side}`}
            lng={hoveredClusterPin.lng}
            lat={hoveredClusterPin.lat}
            anchor="center"
            offsetY={clusterPlacement.side === "top" ? -(PIN_HEIGHT + 18) : 12}
            z={9000}
            interactive={false}
          >
            <ClusterHoverCard jobs={hoveredClusterPin.jobs} placement={clusterPlacement} final={isFinalStack(hoveredClusterPin)} />
          </MapMarker>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {selected && anchoredPopup && selectedAnchor && (
          <MapMarker key={`popup:${selected.id}`} lng={selectedAnchor.lng} lat={selectedAnchor.lat} anchor="center" offsetY={-(PIN_HEIGHT * 1.14 + 14)} z={9500}>
            <PopupCard job={selected} now={now} onOpen={() => onOpen(selected.id)} onClose={() => onSelect(null)} action={jobAction?.(selected)} />
          </MapMarker>
        )}
        {chooserPin && (
          <MapMarker key={`chooser:${chooserPin.key}`} lng={chooserPin.lng} lat={chooserPin.lat} anchor="center" offsetY={-(PIN_HEIGHT * 1.12 + 14)} z={9400}>
            <StackChooser
              jobs={chooserPin.jobs}
              onClose={() => setChooser(null)}
              onChoose={(jobId) => {
                setChooser(null);
                onSelect(jobId);
              }}
            />
          </MapMarker>
        )}
      </AnimatePresence>

      {draftPin && (
        <MapMarker lng={draftPin.lng} lat={draftPin.lat} z={9800} interactive={false}>
          <span className="relative block h-9 w-7">
            <span className="absolute bottom-0 left-1/2 size-2 -translate-x-1/2 translate-y-1/2 rounded-full bg-zinc-900/25 blur-[2px]" />
            <svg viewBox="0 0 28 36" className="size-full drop-shadow-lg" aria-hidden="true">
              <path d="M14 0C6.3 0 0 6.2 0 13.8 0 23.5 14 36 14 36s14-12.5 14-22.2C28 6.2 21.7 0 14 0Z" className="fill-brand-500" />
              <circle cx="14" cy="13.5" r="5" className="fill-white" />
            </svg>
          </span>
        </MapMarker>
      )}
    </>
  );
}
