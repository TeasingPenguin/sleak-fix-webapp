"use client";

import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { MarkerHandle } from "./engine";
import { useMap } from "./map-canvas";

/**
 * Puts React content at a point on the map. The map engine owns the wrapper
 * element and moves it as the map pans and zooms; React renders into it
 * through a portal, so the content can animate freely without fighting the
 * positioning.
 */
export function MapMarker({
  lng,
  lat,
  children,
  anchor = "bottom",
  offsetY = 0,
  z = 0,
  interactive = true,
  draggable = false,
  onDragEnd,
}: {
  lng: number;
  lat: number;
  children: ReactNode;
  /** Which part of the content sits on the point. */
  anchor?: "bottom" | "center";
  /** Pixels to shift the content up (negative) or down from the point. */
  offsetY?: number;
  /** Stacking order among markers. */
  z?: number;
  /** When false the marker ignores the pointer entirely, so the map underneath stays usable. */
  interactive?: boolean;
  draggable?: boolean;
  onDragEnd?: (position: { lng: number; lat: number }) => void;
}) {
  const { map } = useMap();
  const [element] = useState(() => document.createElement("div"));
  const marker = useRef<MarkerHandle | null>(null);
  const dragEnd = useRef(onDragEnd);

  useLayoutEffect(() => {
    dragEnd.current = onDragEnd;
  });

  useLayoutEffect(() => {
    // The position is applied by the effect below, which also runs on mount.
    const created = map.addMarker({ element, anchor, offsetY, draggable, onDragEnd: (position) => dragEnd.current?.(position) });
    marker.current = created;
    return () => {
      created.remove();
      marker.current = null;
    };
  }, [map, element, anchor, offsetY, draggable]);

  useLayoutEffect(() => {
    marker.current?.setLngLat(lng, lat);
  }, [lng, lat, map, element, anchor, offsetY, draggable]);

  useLayoutEffect(() => {
    // Set on the positioned element, which is what stacks against other markers.
    const wrapper = marker.current?.getElement();
    if (!wrapper) return;
    wrapper.style.zIndex = String(z);
    wrapper.style.pointerEvents = interactive ? "" : "none";
  }, [z, interactive, map, element, anchor, offsetY, draggable]);

  return createPortal(children, element);
}
