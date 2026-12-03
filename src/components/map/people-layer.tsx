"use client";

import { motion } from "motion/react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useEscape, useLatest } from "@/lib/client/hooks";
import { initials } from "@/lib/format";
import { boundsOf, isFinalStack, layoutPins, MAX_MAP_ZOOM, zoomToReveal, type StackItem } from "./clusters";
import type { MapInsets } from "./job-map";
import { usePress } from "./job-pin";
import { useMap } from "./map-canvas";
import { MapMarker } from "./map-marker";

/** Somebody to put on the map: where they are, what to call them, and the colour that says what they are. */
export type MapPerson = {
  key: string;
  lat: number;
  lng: number;
  name: string;
  /** Read out by screen readers, and the pin's tooltip. */
  label: string;
  photoUrl: string | null;
  /** The colour of the pin's ring and its corner mark. */
  color: string;
  /** A small mark in the corner: a hard hat, a figure, a tick. */
  mark?: ReactNode;
  /** Drawn fainter: somebody switched off, or already dealt with. */
  faded?: boolean;
};

type Located = MapPerson & { id: string };

/** People's pins are smaller than a job's photo, so they can stand closer before they have to share a stack. */
const RADIUS = 46;
const PIN = 44;
const ENTER = { type: "spring", stiffness: 520, damping: 30, mass: 0.8 } as const;

function useZoom(): number {
  const { map } = useMap();
  const [zoom, setZoom] = useState(() => Math.round(map.getZoom() * 20) / 20);
  useEffect(() => map.on("zoom", () => setZoom(Math.round(map.getZoom() * 20) / 20)), [map]);
  return zoom;
}

function PersonPin({ person, state, onPress, onHoverChange }: { person: MapPerson; state: "idle" | "hover" | "selected"; onPress: () => void; onHoverChange: (hovering: boolean) => void }) {
  const press = usePress(onPress);
  return (
    <motion.div style={{ width: PIN, height: PIN }} initial={{ opacity: 0, scale: 0.2 }} animate={{ opacity: person.faded && state === "idle" ? 0.6 : 1, scale: 1, transition: ENTER }}>
      <motion.button
        type="button"
        data-testid="person-pin"
        data-person={person.key}
        data-state={state}
        aria-label={person.label}
        aria-pressed={state === "selected"}
        title={person.label}
        {...press}
        onPointerEnter={(event) => event.pointerType === "mouse" && onHoverChange(true)}
        onPointerLeave={(event) => event.pointerType === "mouse" && onHoverChange(false)}
        onFocus={(event) => event.currentTarget.matches(":focus-visible") && onHoverChange(true)}
        onBlur={() => onHoverChange(false)}
        animate={{ scale: state === "selected" ? 1.2 : state === "hover" ? 1.1 : 1 }}
        whileTap={{ scale: 0.95 }}
        transition={{ type: "spring", stiffness: 480, damping: 26 }}
        className="relative block size-full cursor-pointer rounded-full bg-white outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2"
        style={{ boxShadow: `0 0 0 ${state === "selected" ? 4 : 3}px ${person.color}, 0 0 0 ${state === "selected" ? 6 : 5}px rgb(255 255 255 / 0.9), 0 6px 16px -4px rgb(24 24 27 / 0.45)` }}
      >
        <span className="grid size-full place-items-center overflow-hidden rounded-full bg-zinc-100 text-[13px] font-semibold tracking-tight text-zinc-700">
          {/* eslint-disable-next-line @next/next/no-img-element -- a small private photo behind the admin's sign-in */}
          {person.photoUrl ? <img src={person.photoUrl} alt="" className="size-full object-cover" draggable={false} /> : initials(person.name)}
        </span>
        {person.mark && (
          <span className="absolute -bottom-1 -right-1 grid size-[19px] place-items-center rounded-full text-white ring-2 ring-white" style={{ backgroundColor: person.color }} aria-hidden="true">
            {person.mark}
          </span>
        )}
      </motion.button>
    </motion.div>
  );
}

function StackPin({ people, active, label, onPress }: { people: MapPerson[]; active: boolean; label: string; onPress: () => void }) {
  const press = usePress(onPress);
  // One colour when everybody in the stack is the same kind of thing; otherwise plain.
  const color = people.every((p) => p.color === people[0].color) ? people[0].color : "#18181b";
  return (
    <motion.div style={{ width: PIN, height: PIN }} initial={{ opacity: 0, scale: 0.2 }} animate={{ opacity: 1, scale: 1, transition: ENTER }}>
      <motion.button
        type="button"
        data-testid="people-stack"
        data-count={people.length}
        aria-label={label}
        title={label}
        {...press}
        animate={{ scale: active ? 1.12 : 1 }}
        whileHover={{ scale: 1.08 }}
        whileTap={{ scale: 0.95 }}
        transition={{ type: "spring", stiffness: 480, damping: 26 }}
        className="grid size-full cursor-pointer place-items-center rounded-full text-[14px] font-semibold tabular-nums text-white outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2"
        style={{ backgroundColor: color, boxShadow: "0 0 0 3px rgb(255 255 255 / 0.95), 0 6px 16px -4px rgb(24 24 27 / 0.45)" }}
      >
        {people.length}
      </motion.button>
    </motion.div>
  );
}

/** A card hanging above a pin, with a little tail pointing at it. */
function Bubble({ children, width, testId }: { children: ReactNode; width: number; testId: string }) {
  return (
    <div className="relative h-0 w-0">
      <motion.div
        data-testid={testId}
        className="absolute bottom-0 left-1/2 -translate-x-1/2"
        style={{ width, transformOrigin: "50% 100%" }}
        initial={{ opacity: 0, y: 8, scale: 0.94 }}
        animate={{ opacity: 1, y: 0, scale: 1, transition: { type: "spring", stiffness: 520, damping: 34, mass: 0.7 } }}
      >
        <div className="relative rounded-2xl bg-white shadow-pop ring-1 ring-zinc-900/5">
          <span aria-hidden="true" className="absolute -bottom-[6px] left-1/2 size-3.5 -translate-x-1/2 rotate-45 rounded-[3px] bg-white" />
          <div className="relative">{children}</div>
        </div>
      </motion.div>
    </div>
  );
}

/**
 * People on the map: the admin's tradesmen and customers while they are being
 * searched for, or whoever is waiting to have their ID checked. It sits
 * inside the same map as the jobs and is written against the same engine, so
 * it works on either of them.
 *
 * Pins that would overlap share a stack, as jobs do. The map follows the
 * list: whenever who is shown changes, it reframes on them.
 *
 * Pins drop in, and go without ceremony. Who is on the map changes with every
 * letter typed into the search, and a pin still fading out from three letters
 * ago is a pin that can be pressed by mistake.
 */
export function PeopleLayer({
  people,
  selectedKey,
  hoveredKey,
  onSelect,
  onHover,
  insets,
  card,
}: {
  people: MapPerson[];
  selectedKey: string | null;
  hoveredKey: string | null;
  onSelect: (key: string | null) => void;
  onHover: (key: string | null) => void;
  insets: MapInsets;
  /** What to show above a pin once it has been pressed. */
  card: (key: string) => ReactNode;
}) {
  const { map } = useMap();
  const zoom = useZoom();
  const located = useMemo<Located[]>(() => people.map((p) => ({ ...p, id: p.key })), [people]);
  const pins = useMemo(() => layoutPins(located, zoom, RADIUS), [located, zoom]);
  const [chooser, setChooser] = useState<string | null>(null);
  if (chooser && selectedKey) setChooser(null);
  const latest = useLatest({ insets, located, onSelect, closeChooser: () => setChooser(null) });

  const selected = selectedKey ? (located.find((p) => p.key === selectedKey) ?? null) : null;
  const pinOf = (key: string) => pins.find((pin) => (pin.kind === "job" ? pin.job.key === key : pin.jobs.some((p) => p.key === key)));
  const selectedPin = selected ? pinOf(selected.key) : undefined;
  const anchor = selectedPin && (selectedPin.kind === "job" || isFinalStack(selectedPin)) ? selectedPin : undefined;
  const chooserPin = chooser ? pins.find((pin): pin is StackItem<Located> => pin.kind === "cluster" && pin.key === chooser) : undefined;

  const offset = (): [number, number] => {
    const i = latest.current.insets;
    return [(i.left - i.right) / 2, (i.top - i.bottom) / 2];
  };

  // Frame whoever is showing, each time that changes. A short wait means a word being typed moves the map once, not once a letter.
  const frameKey = useMemo(
    () =>
      located
        .map((p) => p.key)
        .sort()
        .join("|"),
    [located],
  );
  // The reframing that is waiting to happen, if one is. Anything the person does to the map themselves in the
  // meantime cancels it: a move made a moment after ticking a town must not be undone a moment after that.
  const pendingFrame = useRef<ReturnType<typeof setTimeout> | null>(null);
  const leaveTheMapAlone = () => {
    if (pendingFrame.current) clearTimeout(pendingFrame.current);
    pendingFrame.current = null;
  };
  useEffect(() => {
    pendingFrame.current = setTimeout(() => {
      pendingFrame.current = null;
      const points = latest.current.located;
      if (points.length === 0) return;
      const i = latest.current.insets;
      if (points.length === 1) {
        map.easeTo({ center: [points[0].lng, points[0].lat], zoom: 11.5, offset: offset(), duration: 800 });
        return;
      }
      map.fitBounds(boundsOf(points), { padding: { top: i.top + 60, bottom: i.bottom + 50, left: i.left + 50, right: i.right + 50 }, maxZoom: 12, duration: 850 });
    }, 320);
    return leaveTheMapAlone;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `offset` only reads a ref
  }, [frameKey, map, latest]);
  useEffect(
    () =>
      map.on("movestart", (event) => {
        if (event.byUser) leaveTheMapAlone();
      }),
    [map],
  );

  // Bring whoever was picked into clear view, out of any stack they were in, with room above for their card.
  useEffect(() => {
    if (!selectedKey) return;
    const points = latest.current.located;
    const person = points.find((p) => p.key === selectedKey);
    if (!person) return;
    leaveTheMapAlone();
    const needed = zoomToReveal(points, person.id, MAX_MAP_ZOOM, RADIUS)?.zoom ?? 0;
    const [dx, dy] = offset();
    map.easeTo({ center: [person.lng, person.lat], zoom: Math.max(map.getZoom(), Math.min(MAX_MAP_ZOOM, needed + 0.25)), offset: [dx, dy + 70], duration: 700 });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `offset` only reads a ref
  }, [selectedKey, map, latest]);

  useEffect(
    () =>
      map.on("click", (event) => {
        if ((event.target as Element | null)?.closest?.(".maplibregl-marker")) return;
        latest.current.closeChooser();
        latest.current.onSelect(null);
      }),
    [map, latest],
  );
  useEscape(Boolean(chooser), () => setChooser(null));
  useEscape(Boolean(selectedKey) && !chooser, () => onSelect(null));

  const openStack = (pin: StackItem<Located>) => {
    leaveTheMapAlone();
    onSelect(null);
    if (isFinalStack(pin)) {
      // These share a spot and no zoom will part them: offer a list to pick from instead.
      setChooser((open) => (open === pin.key ? null : pin.key));
      const [dx, dy] = offset();
      map.easeTo({ center: [pin.lng, pin.lat], offset: [dx, dy + 90], duration: 500 });
      return;
    }
    setChooser(null);
    const i = latest.current.insets;
    const padding = { top: i.top + 90, bottom: i.bottom + 70, left: i.left + 70, right: i.right + 70 };
    const bounds = boundsOf(pin.jobs);
    const framed = map.zoomForBounds(bounds, { padding, maxZoom: 15 });
    map.easeTo({
      center: [(bounds[0][0] + bounds[1][0]) / 2, (bounds[0][1] + bounds[1][1]) / 2],
      zoom: Math.max(framed ?? 0, Math.min(MAX_MAP_ZOOM, (pin.splitZoom ?? 0) + 0.2)),
      offset: [(padding.left - padding.right) / 2, (padding.top - padding.bottom) / 2],
      duration: 800,
    });
  };

  return (
    <>
      {pins.map((pin) => {
        const depth = 1000 + Math.round((62 - pin.lat) * 60);
        if (pin.kind === "cluster") {
          const holds = Boolean(selected && pin.jobs.some((p) => p.key === selected.key)) || chooser === pin.key;
          const lit = holds || Boolean(hoveredKey && pin.jobs.some((p) => p.key === hoveredKey));
          const final = isFinalStack(pin);
          return (
            <MapMarker key={pin.key} lng={pin.lng} lat={pin.lat} anchor="center" z={holds ? 6000 : lit ? 5000 : depth}>
              <StackPin people={pin.jobs} active={lit} label={final ? `${pin.jobs.length} people at the same spot. Choose one.` : `${pin.jobs.length} people close together. Zoom in.`} onPress={() => openStack(pin)} />
            </MapMarker>
          );
        }
        const state = pin.job.key === selectedKey ? "selected" : pin.job.key === hoveredKey ? "hover" : "idle";
        return (
          <MapMarker key={pin.key} lng={pin.lng} lat={pin.lat} anchor="center" z={state === "selected" ? 6000 : state === "hover" ? 5000 : depth}>
            <PersonPin person={pin.job} state={state} onHoverChange={(hovering) => onHover(hovering ? pin.job.key : null)} onPress={() => onSelect(pin.job.key === selectedKey ? null : pin.job.key)} />
          </MapMarker>
        );
      })}

      {selected && anchor && (
        <MapMarker key={`card:${selected.key}`} lng={anchor.lng} lat={anchor.lat} anchor="center" offsetY={-(PIN / 2 + 16)} z={9500}>
          <Bubble width={284} testId="person-card">
            {card(selected.key)}
          </Bubble>
        </MapMarker>
      )}
      {chooserPin && (
        <MapMarker key={`chooser:${chooserPin.key}`} lng={chooserPin.lng} lat={chooserPin.lat} anchor="center" offsetY={-(PIN / 2 + 16)} z={9400}>
          <Bubble width={264} testId="people-chooser">
            <p className="px-3.5 pb-1 pt-3 text-[11.5px] font-semibold uppercase tracking-wider text-zinc-400">{chooserPin.jobs.length} at this spot</p>
            <ul className="scroll-slim max-h-[232px] overflow-y-auto overscroll-contain p-1.5 pt-0">
              {chooserPin.jobs.map((person) => (
                <li key={person.key}>
                  <button
                    type="button"
                    onClick={() => {
                      setChooser(null);
                      onSelect(person.key);
                    }}
                    className="flex w-full items-center gap-2.5 rounded-xl px-2 py-1.5 text-left hover:bg-zinc-100"
                  >
                    <span className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: person.color }} aria-hidden="true" />
                    <span className="min-w-0 flex-1 truncate text-[13.5px] font-medium text-zinc-900">{person.name}</span>
                  </button>
                </li>
              ))}
            </ul>
          </Bubble>
        </MapMarker>
      )}
    </>
  );
}
