/**
 * Camera maths for the simple (no-WebGL) map: where places land on screen,
 * how to frame a set of them, and the paths the camera takes between views.
 * Nothing here touches the page, so all of it is unit-tested.
 */

import { toUnit, WORLD, worldSize, type UnitPoint } from "./mercator";

/** Where the map is looking: the place in the middle of the view, and how far in. */
export type Camera = { x: number; y: number; zoom: number };
export type Size = { width: number; height: number };
export type Padding = { top: number; right: number; bottom: number; left: number };
/** `[[west, south], [east, north]]` in degrees. */
export type Bounds = [[number, number], [number, number]];
export type ScreenPoint = { x: number; y: number };

export const NO_PADDING: Padding = { top: 0, right: 0, bottom: 0, left: 0 };

/** Where a place is drawn, in pixels from the top-left corner of the view. */
export function toScreen(camera: Camera, size: Size, place: UnitPoint): ScreenPoint {
  const world = worldSize(camera.zoom);
  return { x: (place.x - camera.x) * world + size.width / 2, y: (place.y - camera.y) * world + size.height / 2 };
}

/** The place drawn at a screen position. */
export function fromScreen(camera: Camera, size: Size, x: number, y: number): UnitPoint {
  const world = worldSize(camera.zoom);
  return { x: camera.x + (x - size.width / 2) / world, y: camera.y + (y - size.height / 2) / world };
}

/** The camera centre that draws `place` this many pixels right of, and below, the middle of the view. */
export function centreFor(place: UnitPoint, zoom: number, offset: readonly [number, number] = [0, 0]): UnitPoint {
  const world = worldSize(zoom);
  return { x: place.x - offset[0] / world, y: place.y - offset[1] / world };
}

/** Changes the zoom while keeping whatever is under a screen position exactly where it is. */
export function zoomAround(camera: Camera, size: Size, x: number, y: number, zoom: number): Camera {
  const anchor = fromScreen(camera, size, x, y);
  const world = worldSize(zoom);
  return { x: anchor.x - (x - size.width / 2) / world, y: anchor.y - (y - size.height / 2) / world, zoom };
}

/**
 * Whole zoom levels are the only ones at which image tiles are drawn at their
 * true size, so the simple map always comes to rest on one. `up` is for "at
 * least this close" (parting a stack of pins), `down` for "everything must
 * still fit".
 */
export function snapZoom(zoom: number, mode: "up" | "down" | "nearest"): number {
  const near = Math.round(zoom);
  // Arithmetic noise shouldn't push 12.000001 up to 13.
  if (Math.abs(zoom - near) < 0.02) return near;
  return mode === "up" ? Math.ceil(zoom) : mode === "down" ? Math.floor(zoom) : near;
}

/** The camera that frames a box, leaving `padding` pixels clear at each edge. */
export function cameraForBounds(bounds: Bounds, size: Size, options: { padding?: Padding; maxZoom?: number; minZoom?: number; whole?: boolean } = {}): Camera {
  const padding = options.padding ?? NO_PADDING;
  const maxZoom = options.maxZoom ?? 22;
  const minZoom = options.minZoom ?? 0;
  const a = toUnit(bounds[0][0], bounds[1][1]);
  const b = toUnit(bounds[1][0], bounds[0][1]);
  const roomX = Math.max(1, size.width - padding.left - padding.right);
  const roomY = Math.max(1, size.height - padding.top - padding.bottom);
  // A box with no width or height (a single point) fits at any zoom.
  let zoom = Math.min(Math.log2(roomX / (Math.abs(b.x - a.x) * WORLD)), Math.log2(roomY / (Math.abs(b.y - a.y) * WORLD)));
  if (!Number.isFinite(zoom)) zoom = maxZoom;
  zoom = Math.min(zoom, maxZoom);
  if (options.whole) zoom = snapZoom(zoom, "down");
  zoom = Math.max(zoom, minZoom);
  // The middle of the box belongs in the middle of the room that's left, not the middle of the view.
  const centre = centreFor({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, zoom, [(padding.left - padding.right) / 2, (padding.top - padding.bottom) / 2]);
  return { ...centre, zoom };
}

/** How far the camera may go: a zoom range, and a box its centre has to stay inside. */
export type Limits = { minZoom: number; maxZoom: number; left: number; top: number; right: number; bottom: number };

export function limitsFor(bounds: Bounds, minZoom: number, maxZoom: number): Limits {
  const a = toUnit(bounds[0][0], bounds[1][1]);
  const b = toUnit(bounds[1][0], bounds[0][1]);
  return { minZoom, maxZoom, left: Math.min(a.x, b.x), right: Math.max(a.x, b.x), top: Math.min(a.y, b.y), bottom: Math.max(a.y, b.y) };
}

const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));

/** Pulls a camera back inside its limits. `slack` lets the zoom overshoot a little mid-gesture. */
export function clampCamera(camera: Camera, limits: Limits, slack = 0): Camera {
  return {
    x: clamp(camera.x, limits.left, limits.right),
    y: clamp(camera.y, limits.top, limits.bottom),
    zoom: clamp(camera.zoom, limits.minZoom - slack, limits.maxZoom + slack),
  };
}

/** A camera path: where to be at each point from 0 (the start) to 1 (the end). */
export type Path = (k: number) => Camera;

/**
 * A straight move: the destination slides to the middle of the view at a
 * steady pace while the zoom changes, like zooming with the mouse on a spot
 * that is being dragged to the centre. Nothing swings out of view on the way.
 */
export function glide(from: Camera, to: Camera, size: Size): Path {
  const start = toScreen(from, size, to);
  const dx = start.x - size.width / 2;
  const dy = start.y - size.height / 2;
  return (k) => {
    if (k >= 1) return to;
    const zoom = from.zoom + (to.zoom - from.zoom) * k;
    const world = worldSize(zoom);
    return { x: to.x - (dx * (1 - k)) / world, y: to.y - (dy * (1 - k)) / world, zoom };
  };
}

/**
 * A journey: pull back, travel, and come in again, on the path that looks
 * smoothest to the eye (van Wijk and Nuij, "Smooth and efficient zooming and
 * panning", the same one MapLibre's flyTo uses). `curve` is how high it climbs.
 */
export function flight(from: Camera, to: Camera, size: Size, curve = 1.42): Path {
  const scale = worldSize(from.zoom);
  const fx = from.x * scale;
  const fy = from.y * scale;
  const dx = to.x * scale - fx;
  const dy = to.y * scale - fy;
  const distance = Math.hypot(dx, dy);
  // Hardly going anywhere: it's just a zoom.
  if (distance < 0.5) return glide(from, to, size);

  const w0 = Math.max(size.width, size.height);
  const w1 = w0 / 2 ** (to.zoom - from.zoom);
  const rho2 = curve * curve;
  const r = (end: boolean) => {
    const b = (w1 * w1 - w0 * w0 + (end ? -1 : 1) * rho2 * rho2 * distance * distance) / (2 * (end ? w1 : w0) * rho2 * distance);
    return Math.log(Math.sqrt(b * b + 1) - b);
  };
  const r0 = r(false);
  const length = (r(true) - r0) / curve;
  if (!Number.isFinite(length) || Math.abs(length) < 1e-9) return glide(from, to, size);

  const width = (s: number) => Math.cosh(r0) / Math.cosh(r0 + curve * s);
  const along = (s: number) => (w0 * ((Math.cosh(r0) * Math.tanh(r0 + curve * s) - Math.sinh(r0)) / rho2)) / distance;
  return (k) => {
    if (k >= 1) return to;
    const s = k * length;
    const u = along(s);
    return { x: (fx + dx * u) / scale, y: (fy + dy * u) / scale, zoom: from.zoom + Math.log2(1 / width(s)) };
  };
}

/** The CSS `ease` timing curve, which is also what MapLibre moves its camera with. */
export function ease(t: number): number {
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  // cubic-bezier(0.25, 0.1, 0.25, 1): solve x(s) = t for s, then return y(s).
  const bez = (s: number, p1: number, p2: number) => 3 * (1 - s) * (1 - s) * s * p1 + 3 * (1 - s) * s * s * p2 + s * s * s;
  let low = 0;
  let high = 1;
  let s = t;
  for (let i = 0; i < 24; i++) {
    const x = bez(s, 0.25, 0.25);
    if (Math.abs(x - t) < 1e-5) break;
    if (x < t) low = s;
    else high = s;
    s = (low + high) / 2;
  }
  return bez(s, 0.1, 1);
}

/* --------------------------------- tiles --------------------------------- */

/** Image tiles are 256 pixels square. */
export const TILE = 256;

/** The tile level drawn at its true size at this map zoom (the world is 512px at zoom 0, a tile 256px). */
export function tileZoomFor(zoom: number, minTile = 0, maxTile = 19): number {
  return clamp(Math.round(zoom) + 1, minTile, maxTile);
}

/** A rectangle of tiles at one level, inclusive at both ends. */
export type TileRange = { z: number; x0: number; x1: number; y0: number; y1: number };

/** The tiles of level `z` needed to cover a view, plus `margin` tiles all round. */
export function tileRange(camera: Camera, size: Size, z: number, margin = 0): TileRange {
  const n = 2 ** z;
  const world = worldSize(camera.zoom);
  const halfWidth = size.width / 2 / world;
  const halfHeight = size.height / 2 / world;
  const tile = (value: number) => clamp(value, 0, n - 1);
  return {
    z,
    x0: tile(Math.floor((camera.x - halfWidth) * n) - margin),
    x1: tile(Math.floor((camera.x + halfWidth) * n) + margin),
    y0: tile(Math.floor((camera.y - halfHeight) * n) - margin),
    y1: tile(Math.floor((camera.y + halfHeight) * n) + margin),
  };
}

export function tileCount(range: TileRange): number {
  return (range.x1 - range.x0 + 1) * (range.y1 - range.y0 + 1);
}

/** Fills in a tile address template: `{z}`, `{x}`, `{y}`, and optionally `{s}` (a, b or c) and `{r}` (@2x on sharp screens). */
export function tileUrl(template: string, z: number, x: number, y: number, retina = false): string {
  return template
    .replace("{z}", String(z))
    .replace("{x}", String(x))
    .replace("{y}", String(y))
    .replace("{s}", "abc"[(x + y) % 3])
    .replace("{r}", retina ? "@2x" : "");
}
