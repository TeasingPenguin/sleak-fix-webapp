/**
 * What the app needs from a map, and nothing more.
 *
 * Two things can draw it:
 *
 * - `gl-engine.ts`: MapLibre, vector tiles drawn with WebGL. Smooth, sharp at
 *   every zoom, and what almost every phone and computer will get.
 * - `lite-engine.ts`: plain image tiles moved about with CSS. Used when the
 *   browser has no WebGL2 (a remote desktop or virtual machine with no
 *   graphics card, an embedded preview pane, a locked-down work laptop).
 *
 * Everything above this file (pins, cards, the camera moves in `job-map.tsx`)
 * is written against `MapEngine`, so it behaves the same on either.
 */

import type { Bounds, Padding } from "./camera";

export type { Bounds, Padding };

export type LngLat = { lng: number; lat: number };

/** The British Isles with some sea around them. The map can't be dragged beyond this. */
export const UK_BOUNDS: Bounds = [
  [-14.5, 47.6],
  [7.5, 62.6],
];

/** Great Britain framed whole: where the map opens before it settles on the jobs. */
export const UK_OVERVIEW = { center: [-3.4, 54.6] as [number, number], zoom: 4.7 };

export type CameraMove = {
  /** `[lng, lat]` to bring to the middle of the view. Omit to stay put (a plain zoom). */
  center?: [number, number];
  zoom?: number;
  /** Draw `center` this many pixels right of, and below, the middle instead. */
  offset?: [number, number];
  /** Milliseconds. 0 jumps. */
  duration: number;
};

export type MapEvents = {
  /** The zoom level changed (many times a second during a zoom). */
  zoom: () => void;
  /** A camera move is starting. `byUser` is true for drags, pinches and wheel zooms. */
  movestart: (event: { byUser: boolean }) => void;
  /** A click or tap on the map, including on a marker (check `target`). */
  click: (event: { lngLat: LngLat; target: EventTarget | null }) => void;
};

export type MarkerOptions = {
  /** The element to position. The engine styles and moves it; put your content inside. */
  element: HTMLElement;
  /** Which part of the element sits on the point. */
  anchor: "bottom" | "center";
  /** Pixels to shift the element down (or, negative, up) from there. */
  offsetY: number;
  draggable: boolean;
  onDragEnd?: (position: LngLat) => void;
};

export type MarkerHandle = {
  /** The positioned element, for stacking order and pointer-events. */
  getElement: () => HTMLElement;
  setLngLat: (lng: number, lat: number) => void;
  remove: () => void;
};

export type MapEngine = {
  readonly kind: "gl" | "lite";
  getZoom: () => number;
  getContainer: () => HTMLElement;
  /** Where a place is drawn, in pixels from the top-left of the map. */
  project: (lng: number, lat: number) => { x: number; y: number };
  /** A direct move. */
  easeTo: (move: CameraMove) => void;
  /** A journey: pulls back, travels, comes in again. For going somewhere far away. */
  flyTo: (move: CameraMove & { curve?: number }) => void;
  panBy: (dx: number, dy: number, duration: number) => void;
  fitBounds: (bounds: Bounds, options: { padding: Padding; maxZoom: number; duration: number }) => void;
  /** The zoom `fitBounds` would settle on. */
  zoomForBounds: (bounds: Bounds, options: { padding: Padding; maxZoom: number }) => number | null;
  /** Subscribes; call the result to unsubscribe. */
  on: <K extends keyof MapEvents>(type: K, handler: MapEvents[K]) => () => void;
  /** Shades a circle on the ground ("somewhere in here"), or clears it. */
  setArea: (area: { lng: number; lat: number; radiusMetres: number } | null) => void;
  addMarker: (options: MarkerOptions) => MarkerHandle;
  remove: () => void;
};

export type EngineOptions = {
  center: [number, number];
  zoom: number;
  /**
   * For a map embedded in a scrolling page: one finger (or the wheel) scrolls the page,
   * two fingers (or Ctrl + wheel) move the map, instead of the map swallowing the scroll.
   */
  cooperative: boolean;
  /** Told when the map's background can't be loaded (no internet, tile server down) and when it recovers. */
  onBackground?: (ok: boolean) => void;
};

let webgl2: boolean | null = null;

/** Whether this browser can give us a WebGL2 context, which MapLibre needs. Checked once. */
export function hasWebGL2(): boolean {
  if (webgl2 !== null) return webgl2;
  try {
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("webgl2");
    webgl2 = Boolean(context);
    // Browsers only allow a handful of live contexts; hand this one straight back.
    context?.getExtension("WEBGL_lose_context")?.loseContext();
  } catch {
    webgl2 = false;
  }
  return webgl2;
}

/**
 * Which engine to start with. `?map=lite` or `?map=gl` in the address forces
 * one, which is handy for comparing them or for a machine where WebGL exists
 * but crawls.
 */
export function preferredEngine(): "gl" | "lite" {
  const forced = new URLSearchParams(window.location.search).get("map");
  if (forced === "lite" || forced === "gl") return forced;
  return hasWebGL2() ? "gl" : "lite";
}
