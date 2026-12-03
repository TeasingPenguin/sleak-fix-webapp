"use client";

import "maplibre-gl/dist/maplibre-gl.css";
import { createContext, use, useEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/cn";
import { preferredEngine, UK_OVERVIEW, type EngineOptions, type MapEngine } from "./engine";

export type MapHandle = { map: MapEngine };

const MapContext = createContext<MapHandle | null>(null);

/** The live map, for components rendered inside `<MapCanvas>`. */
export function useMap(): MapHandle {
  const handle = use(MapContext);
  if (!handle) throw new Error("useMap must be used inside <MapCanvas>");
  return handle;
}

export type MapCanvasProps = {
  children?: ReactNode;
  className?: string;
  center?: [number, number];
  zoom?: number;
  /**
   * For a map embedded in a scrolling page: one finger scrolls the page and
   * two fingers move the map, instead of the map swallowing the scroll.
   */
  cooperative?: boolean;
  /** Called once the map exists. */
  onReady?: (handle: MapHandle) => void;
};

/**
 * Starts a map and shares it with its children, which are only rendered once
 * it exists, so they can use it unconditionally.
 *
 * It starts the WebGL map where the browser can run one and the simple
 * image-tile map where it can't (see `engine.ts`). Both are loaded on demand:
 * MapLibre is over a megabyte, and most people never need the other.
 */
export function MapCanvas({ children, className, center, zoom, cooperative = false, onReady }: MapCanvasProps) {
  const container = useRef<HTMLDivElement>(null);
  const [handle, setHandle] = useState<MapHandle | null>(null);
  const [failed, setFailed] = useState(false);
  const [offline, setOffline] = useState(false);
  // Read once: the initial camera must not re-create the map when a parent re-renders.
  const initial = useRef({ center: center ?? UK_OVERVIEW.center, zoom: zoom ?? UK_OVERVIEW.zoom, cooperative, onReady });

  useEffect(() => {
    let cancelled = false;
    let engine: MapEngine | null = null;
    const options: EngineOptions = {
      center: initial.current.center,
      zoom: initial.current.zoom,
      cooperative: initial.current.cooperative,
      onBackground: (ok) => {
        if (!cancelled) setOffline(!ok);
      },
    };

    void (async () => {
      if (preferredEngine() === "gl") {
        try {
          const { loadGl } = await import("./gl-engine");
          const create = await loadGl();
          if (cancelled || !container.current) return;
          engine = create(container.current, options);
        } catch (error) {
          if (cancelled || !container.current) return;
          console.warn("[map] The WebGL map couldn't start; using the simple map instead.", error);
          // MapLibre may have got part-way through setting the element up.
          container.current.replaceChildren();
          container.current.classList.remove("maplibregl-map");
        }
      }

      if (!engine) {
        try {
          const { createLiteEngine } = await import("./lite-engine");
          if (cancelled || !container.current) return;
          engine = createLiteEngine(container.current, options);
        } catch (error) {
          if (cancelled) return;
          console.error("[map] could not start", error);
          setFailed(true);
          return;
        }
      }

      const ready: MapHandle = { map: engine };
      setHandle(ready);
      initial.current.onReady?.(ready);
    })();

    return () => {
      cancelled = true;
      engine?.remove();
      setHandle(null);
    };
  }, []);

  if (failed) {
    return (
      <div className={cn("relative bg-map", className)}>
        <div className="absolute inset-0 grid place-items-center p-6 text-center text-sm text-zinc-500">The map couldn&apos;t start on this device. Everything else still works.</div>
      </div>
    );
  }

  return (
    <div className={cn("relative overflow-hidden bg-map", className)}>
      {/* The map engine takes this element over. MapLibre's stylesheet sets it to position: relative, so size it by width and height. */}
      <div ref={container} className="size-full" data-testid="map" data-ready={handle ? "true" : "false"} data-engine={handle?.map.kind} />
      {handle && <MapContext value={handle}>{children}</MapContext>}
      {offline && (
        <div className="pointer-events-none absolute bottom-3 left-1/2 z-10 -translate-x-1/2 rounded-full bg-zinc-900/85 px-3 py-1.5 text-xs font-medium text-white shadow-lg">
          Map background unavailable. Pins are still in the right place.
        </div>
      )}
    </div>
  );
}
