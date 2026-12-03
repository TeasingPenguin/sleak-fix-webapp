import {
  cameraForBounds,
  centreFor,
  clampCamera,
  ease,
  flight,
  fromScreen,
  glide,
  limitsFor,
  snapZoom,
  TILE,
  tileCount,
  tileRange,
  tileUrl,
  tileZoomFor,
  toScreen,
  zoomAround,
  type Camera,
  type Path,
  type Size,
  type TileRange,
} from "./camera";
import { UK_BOUNDS, type EngineOptions, type MapEngine, type MapEvents, type MarkerHandle, type MarkerOptions } from "./engine";
import { fromUnit, metresPerPixel, toUnit, worldSize, type UnitPoint } from "./mercator";

/**
 * The simple map: ordinary image tiles, positioned with CSS.
 *
 * It exists for browsers with no WebGL2, where MapLibre can't start: remote
 * desktops and virtual machines with no graphics card, embedded preview
 * panes, some locked-down work laptops. It needs nothing but `<img>` and CSS
 * transforms, so it runs anywhere, and on a machine with no graphics card it
 * is far lighter than drawing vector tiles in software.
 *
 * It does what the app uses a map for: drag, wheel and pinch to move, the
 * camera moves the pins rely on, markers, and the shaded "about here" circle.
 * Image tiles are only sharp at whole zoom levels, so unlike the WebGL map it
 * always comes to rest on one.
 *
 * Tiles come from OpenStreetMap's own servers by default, which are free but
 * meant for light use. Point `NEXT_PUBLIC_MAP_RASTER_URL` at another provider
 * before relying on this for real traffic.
 */

const CUSTOM_TILES = process.env.NEXT_PUBLIC_MAP_RASTER_URL || "";
const TILE_TEMPLATE = CUSTOM_TILES || "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
const CUSTOM_CREDIT = process.env.NEXT_PUBLIC_MAP_RASTER_CREDIT || "";

const MIN_ZOOM = 4;
const MAX_ZOOM = 18;
const MAX_TILE_ZOOM = 19;
/**
 * This tile level is loaded for the whole of the British Isles (a dozen tiles)
 * and never thrown away, so there is always something under a fast move, if
 * a blurry something, rather than a blank.
 */
const BACKDROP = 5;

type Tile = { img: HTMLImageElement; x: number; y: number; done: boolean; retried: boolean };
type Level = { z: number; el: HTMLDivElement; ox: number; oy: number; tiles: Map<string, Tile> };
type Marker = { element: HTMLElement; place: UnitPoint; anchor: string; offsetY: number };
type Sample = { t: number; x: number; y: number };

const easeOut = (t: number) => 1 - (1 - t) ** 3;
const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));

function div(className: string): HTMLDivElement {
  const el = document.createElement("div");
  el.className = className;
  return el;
}

class LiteMap implements MapEngine {
  readonly kind = "lite" as const;

  private camera: Camera;
  private size: Size;
  private readonly limits = limitsFor(UK_BOUNDS, MIN_ZOOM, MAX_ZOOM);
  private readonly tilesPane = div("litemap-tiles");
  private readonly overlayPane = div("litemap-overlay");
  private readonly markersPane = div("litemap-markers");
  private readonly areaEl = div("litemap-area");
  private readonly levels = new Map<number, Level>();
  private readonly markers = new Set<Marker>();
  private readonly handlers: { [K in keyof MapEvents]: Set<MapEvents[K]> } = { zoom: new Set(), movestart: new Set(), click: new Set() };
  private readonly teardown: (() => void)[] = [];

  private area: { place: UnitPoint; lat: number; radiusMetres: number } | null = null;
  /** The running camera animation's frame request, or 0. */
  private frame = 0;
  /** Where a running animation will end up; its tiles are fetched while it travels. */
  private destination: Camera | null = null;
  private moving = false;
  private gesturing = false;
  private activeZ = BACKDROP;
  private dragEndedAt = -1e9;
  private wheelSum = 0;
  private wheelTarget: number | null = null;
  private syncTimer: ReturnType<typeof setTimeout> | null = null;
  private pruneTimer: ReturnType<typeof setTimeout> | null = null;
  private wheelTimer: ReturnType<typeof setTimeout> | null = null;
  private loaded = 0;
  private failed = 0;
  private backgroundOk = true;
  private removed = false;

  constructor(
    private readonly container: HTMLElement,
    private readonly options: EngineOptions,
  ) {
    container.classList.add("litemap");
    container.classList.toggle("is-cooperative", options.cooperative);
    container.tabIndex = 0;
    container.setAttribute("role", "region");
    container.setAttribute("aria-label", "Map");

    this.areaEl.hidden = true;
    this.overlayPane.append(this.areaEl);
    container.append(this.tilesPane, this.overlayPane, this.markersPane, this.credit());

    this.size = { width: container.clientWidth, height: container.clientHeight };
    this.camera = clampCamera({ ...toUnit(options.center[0], options.center[1]), zoom: snapZoom(options.zoom, "nearest") }, this.limits);

    this.listen();
    this.loadBackdrop();
    this.settle();
  }

  /* --------------------------------- public --------------------------------- */

  getZoom = () => this.camera.zoom;

  getContainer = () => this.container;

  project = (lng: number, lat: number) => toScreen(this.camera, this.size, toUnit(lng, lat));

  easeTo: MapEngine["easeTo"] = (move) => {
    const to = this.target(move);
    this.animate(glide(this.camera, to, this.size), move.duration, to);
  };

  flyTo: MapEngine["flyTo"] = (move) => {
    const to = this.target(move);
    this.animate(flight(this.camera, to, this.size, move.curve), move.duration, to);
  };

  panBy: MapEngine["panBy"] = (dx, dy, duration) => {
    const world = worldSize(this.camera.zoom);
    // If this interrupts a zoom, finish on the level that zoom was heading for.
    const zoom = this.destination?.zoom ?? snapZoom(this.camera.zoom, "nearest");
    const to = clampCamera({ x: this.camera.x + dx / world, y: this.camera.y + dy / world, zoom }, this.limits);
    this.animate(glide(this.camera, to, this.size), duration, to);
  };

  fitBounds: MapEngine["fitBounds"] = (bounds, { padding, maxZoom, duration }) => {
    const to = clampCamera(cameraForBounds(bounds, this.size, { padding, maxZoom: Math.min(maxZoom, MAX_ZOOM), minZoom: MIN_ZOOM, whole: true }), this.limits);
    this.animate(flight(this.camera, to, this.size), duration, to);
  };

  zoomForBounds: MapEngine["zoomForBounds"] = (bounds, { padding, maxZoom }) =>
    cameraForBounds(bounds, this.size, { padding, maxZoom: Math.min(maxZoom, MAX_ZOOM), minZoom: MIN_ZOOM, whole: true }).zoom;

  on: MapEngine["on"] = (type, handler) => {
    const set = this.handlers[type] as Set<typeof handler>;
    set.add(handler);
    return () => void set.delete(handler);
  };

  setArea: MapEngine["setArea"] = (area) => {
    this.area = area ? { place: toUnit(area.lng, area.lat), lat: area.lat, radiusMetres: area.radiusMetres } : null;
    this.areaEl.hidden = !area;
    this.placeArea();
  };

  addMarker = ({ element, anchor, offsetY, draggable, onDragEnd }: MarkerOptions): MarkerHandle => {
    // The class MapLibre gives its markers, so code that asks "was that click on a marker?" needn't care which map it is.
    element.classList.add("maplibregl-marker", "litemap-marker");
    const marker: Marker = { element, place: { x: 0.5, y: 0.5 }, anchor: anchor === "bottom" ? "-100%" : "-50%", offsetY };
    this.markers.add(marker);
    this.markersPane.append(element);
    this.placeMarker(marker);

    let stopDragging = () => {};
    if (draggable) {
      element.dataset.mapDraggable = "true";
      element.style.touchAction = "none";
      const down = (event: PointerEvent) => {
        if (event.pointerType === "mouse" && event.button !== 0) return;
        // The pin is being moved, not the map.
        event.stopPropagation();
        element.setPointerCapture(event.pointerId);
        const box = this.container.getBoundingClientRect();
        const at = toScreen(this.camera, this.size, marker.place);
        const grab = { x: event.clientX - box.left - at.x, y: event.clientY - box.top - at.y };
        let moved = false;
        const move = (e: PointerEvent) => {
          moved = true;
          marker.place = fromScreen(this.camera, this.size, e.clientX - box.left - grab.x, e.clientY - box.top - grab.y);
          this.placeMarker(marker);
        };
        const up = (e: PointerEvent) => {
          element.removeEventListener("pointermove", move);
          element.removeEventListener("pointerup", up);
          element.removeEventListener("pointercancel", up);
          if (!moved) return;
          this.dragEndedAt = e.timeStamp;
          onDragEnd?.(fromUnit(marker.place.x, marker.place.y));
        };
        element.addEventListener("pointermove", move);
        element.addEventListener("pointerup", up);
        element.addEventListener("pointercancel", up);
      };
      element.addEventListener("pointerdown", down);
      stopDragging = () => element.removeEventListener("pointerdown", down);
    }

    return {
      getElement: () => element,
      setLngLat: (lng, lat) => {
        marker.place = toUnit(lng, lat);
        this.placeMarker(marker);
      },
      remove: () => {
        stopDragging();
        this.markers.delete(marker);
        element.remove();
      },
    };
  };

  remove = () => {
    this.removed = true;
    this.stop();
    for (const timer of [this.syncTimer, this.pruneTimer, this.wheelTimer]) if (timer) clearTimeout(timer);
    for (const undo of this.teardown) undo();
    for (const level of this.levels.values()) for (const tile of level.tiles.values()) this.dropTile(tile);
    this.levels.clear();
    this.markers.clear();
    this.container.replaceChildren();
    this.container.classList.remove("litemap", "is-cooperative", "is-dragging");
    this.container.removeAttribute("tabindex");
    this.container.removeAttribute("role");
    this.container.removeAttribute("aria-label");
    delete this.container.dataset.zoom;
  };

  /* --------------------------------- camera --------------------------------- */

  private emit<K extends keyof MapEvents>(type: K, ...args: Parameters<MapEvents[K]>) {
    for (const handler of [...this.handlers[type]]) (handler as (...a: Parameters<MapEvents[K]>) => void)(...args);
  }

  /** Where a requested move ends: on a whole zoom level, inside the limits. */
  private target(move: { center?: [number, number]; zoom?: number; offset?: [number, number] }): Camera {
    const zoom = move.zoom === undefined ? snapZoom(this.camera.zoom, "nearest") : snapZoom(clamp(move.zoom, MIN_ZOOM, MAX_ZOOM), "up");
    const centre = move.center ? centreFor(toUnit(move.center[0], move.center[1]), zoom, move.offset) : this.camera;
    return clampCamera({ x: centre.x, y: centre.y, zoom: Math.min(zoom, MAX_ZOOM) }, this.limits);
  }

  private reducedMotion(): boolean {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  }

  /** Sets the camera and redraws. `moving` is true for every frame but the last of a move. */
  private apply(camera: Camera, moving: boolean) {
    // Mid-move the zoom may dip outside the range (a long flight pulls right back); at rest it may not.
    const next = clampCamera(camera, this.limits, moving ? 2 : 0);
    const zoomed = next.zoom !== this.camera.zoom;
    this.camera = next;
    this.moving = moving;
    this.render();
    if (zoomed) this.emit("zoom");
  }

  private stop() {
    if (this.frame) cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.destination = null;
    this.wheelTarget = null;
  }

  private animate(path: Path, duration: number, to: Camera, options: { byUser?: boolean; easing?: (t: number) => number } = {}) {
    this.stop();
    this.emit("movestart", { byUser: options.byUser ?? false });
    if (duration <= 0 || this.reducedMotion()) {
      this.apply(to, false);
      this.settle();
      return;
    }
    const easing = options.easing ?? ease;
    this.destination = to;
    this.syncTiles();
    const started = performance.now();
    const step = (now: number) => {
      const k = Math.min(1, (now - started) / duration);
      if (k < 1) {
        this.apply(path(easing(k)), true);
        this.frame = requestAnimationFrame(step);
        return;
      }
      this.frame = 0;
      this.destination = null;
      this.wheelTarget = null;
      this.apply(to, false);
      this.settle();
    };
    this.frame = requestAnimationFrame(step);
  }

  /** A move has finished: fetch what's now in view and tidy up what isn't. */
  private settle() {
    this.moving = false;
    // A drag that interrupted a zoom can leave the map between levels, where tiles are blurred. Finish the job.
    const whole = clamp(snapZoom(this.camera.zoom, "nearest"), MIN_ZOOM, MAX_ZOOM);
    if (Math.abs(whole - this.camera.zoom) > 1e-6 && !this.gesturing) {
      const to = { ...this.camera, zoom: whole };
      this.animate(glide(this.camera, to, this.size), 180, to);
      return;
    }
    // For anyone inspecting the page (and the tests): the level the map has come to rest on.
    this.container.dataset.zoom = String(this.camera.zoom);
    this.syncTiles();
    this.render();
  }

  /** Zooms one or more whole levels, keeping the place under a screen position where it is. */
  private zoomStep(levels: number, x: number, y: number) {
    const from = this.wheelTarget ?? snapZoom(this.camera.zoom, "nearest");
    const zoom = clamp(from + levels, MIN_ZOOM, MAX_ZOOM);
    if (zoom === this.camera.zoom && !this.frame) return;
    const start = this.camera;
    const to = clampCamera(zoomAround(start, this.size, x, y, zoom), this.limits);
    this.animate((k) => (k >= 1 ? to : zoomAround(start, this.size, x, y, start.zoom + (zoom - start.zoom) * k)), 240, to, { byUser: true, easing: easeOut });
    // Further turns of the wheel before this lands carry on from where it is heading, not from where it is.
    this.wheelTarget = this.frame ? zoom : null;
  }

  /* -------------------------------- drawing -------------------------------- */

  private render() {
    const { camera, size } = this;
    const world = worldSize(camera.zoom);
    for (const level of this.levels.values()) {
      const n = 2 ** level.z;
      const scale = world / (TILE * n);
      let x = (level.ox / n - camera.x) * world + size.width / 2;
      let y = (level.oy / n - camera.y) * world + size.height / 2;
      // At rest, on whole pixels, so the tiles are drawn exactly as they were made.
      if (!this.moving && Math.abs(scale - 1) < 1e-6) {
        x = Math.round(x);
        y = Math.round(y);
      }
      level.el.style.transform = `translate3d(${x}px,${y}px,0) scale(${scale})`;
    }
    for (const marker of this.markers) this.placeMarker(marker);
    this.placeArea();
  }

  private placeMarker(marker: Marker) {
    const at = toScreen(this.camera, this.size, marker.place);
    const x = this.moving ? at.x : Math.round(at.x);
    const y = this.moving ? at.y : Math.round(at.y);
    marker.element.style.transform = `translate(${x}px,${y}px) translate(-50%,${marker.anchor}) translate(0,${marker.offsetY}px)`;
  }

  private placeArea() {
    if (!this.area) return;
    const at = toScreen(this.camera, this.size, this.area.place);
    const radius = this.area.radiusMetres / metresPerPixel(this.area.lat, this.camera.zoom);
    this.areaEl.style.width = this.areaEl.style.height = `${radius * 2}px`;
    this.areaEl.style.transform = `translate(${at.x - radius}px,${at.y - radius}px)`;
  }

  private credit(): HTMLElement {
    const el = div("litemap-credit");
    if (CUSTOM_TILES) {
      el.textContent = CUSTOM_CREDIT || "Map data © OpenStreetMap contributors";
    } else {
      const link = document.createElement("a");
      link.href = "https://www.openstreetmap.org/copyright";
      link.target = "_blank";
      link.rel = "noreferrer";
      link.textContent = "OpenStreetMap";
      el.append("© ", link, " contributors");
    }
    return el;
  }

  /* ---------------------------------- tiles ---------------------------------- */

  private level(z: number, around: TileRange): Level {
    let level = this.levels.get(z);
    if (!level) {
      level = { z, el: div("litemap-level"), ox: around.x0, oy: around.y0, tiles: new Map() };
      this.levels.set(z, level);
      this.tilesPane.append(level.el);
    } else if (Math.abs(around.x0 - level.ox) > 160 || Math.abs(around.y0 - level.oy) > 160) {
      // A long way from where this level was first laid out: start measuring from here, to keep the numbers small.
      level.ox = around.x0;
      level.oy = around.y0;
      for (const tile of level.tiles.values()) this.placeTile(level, tile);
    }
    return level;
  }

  private placeTile(level: Level, tile: Tile) {
    tile.img.style.left = `${(tile.x - level.ox) * TILE}px`;
    tile.img.style.top = `${(tile.y - level.oy) * TILE}px`;
  }

  private request(level: Level, range: TileRange) {
    const wanted: { x: number; y: number; far: number }[] = [];
    const midX = (range.x0 + range.x1) / 2;
    const midY = (range.y0 + range.y1) / 2;
    for (let x = range.x0; x <= range.x1; x++) {
      for (let y = range.y0; y <= range.y1; y++) {
        if (!level.tiles.has(`${x}/${y}`)) wanted.push({ x, y, far: Math.hypot(x - midX, y - midY) });
      }
    }
    // The middle of the view first.
    wanted.sort((a, b) => a.far - b.far);
    for (const { x, y } of wanted) {
      const img = new Image(TILE, TILE);
      const tile: Tile = { img, x, y, done: false, retried: false };
      const src = tileUrl(TILE_TEMPLATE, level.z, x, y, window.devicePixelRatio > 1.5);
      img.className = "litemap-tile";
      img.alt = "";
      img.draggable = false;
      img.decoding = "async";
      img.onload = () => {
        tile.done = true;
        img.classList.add("is-loaded");
        this.loaded++;
        this.reportBackground();
        this.pruneSoon();
      };
      img.onerror = () => {
        if (!tile.retried && !this.removed) {
          // One more go after a pause: a dropped connection shouldn't leave a permanent hole.
          tile.retried = true;
          setTimeout(() => {
            if (level.tiles.get(`${x}/${y}`) === tile) img.src = src;
          }, 2500);
          return;
        }
        tile.done = true;
        this.failed++;
        this.reportBackground();
        this.pruneSoon();
      };
      this.placeTile(level, tile);
      level.tiles.set(`${x}/${y}`, tile);
      level.el.append(img);
      img.src = src;
    }
  }

  private dropTile(tile: Tile) {
    tile.img.onload = tile.img.onerror = null;
    // Stops the download if it hasn't finished.
    tile.img.removeAttribute("src");
    tile.img.remove();
  }

  private reportBackground() {
    const ok = this.loaded > 0 || this.failed < 4;
    if (ok === this.backgroundOk) return;
    this.backgroundOk = ok;
    this.options.onBackground?.(ok);
  }

  private loadBackdrop() {
    const n = 2 ** BACKDROP;
    const range: TileRange = {
      z: BACKDROP,
      x0: Math.floor(this.limits.left * n),
      x1: Math.floor(this.limits.right * n),
      y0: Math.floor(this.limits.top * n),
      y1: Math.floor(this.limits.bottom * n),
    };
    this.request(this.level(BACKDROP, range), range);
  }

  /** Makes sure the tiles for the current view (or the view a move is heading for) are on their way. */
  private syncTiles() {
    if (this.removed) return;
    const view = this.destination ?? this.camera;
    const z = tileZoomFor(view.zoom, BACKDROP, MAX_TILE_ZOOM);
    const range = tileRange(view, this.size, z, 1);
    // A view can't sensibly need this many; something is off (a zero-sized container, say), so wait for the next call.
    if (tileCount(range) > 400) return;
    this.activeZ = z;
    this.request(this.level(z, range), range);
    for (const level of this.levels.values()) {
      level.el.style.zIndex = String(level.z === z ? 50 : level.z === BACKDROP ? 0 : 40 - Math.abs(level.z - z));
    }
    this.pruneSoon();
  }

  private syncSoon() {
    if (this.syncTimer) return;
    this.syncTimer = setTimeout(() => {
      this.syncTimer = null;
      this.syncTiles();
    }, 120);
  }

  private pruneSoon() {
    if (this.pruneTimer) clearTimeout(this.pruneTimer);
    // After the fade-in, so an old level isn't pulled out from under a tile that is still appearing.
    this.pruneTimer = setTimeout(() => {
      this.pruneTimer = null;
      this.prune();
    }, 260);
  }

  /** Throws away tiles that are no longer near the view, and old zoom levels once the new one has arrived. */
  private prune() {
    if (this.removed || this.frame || this.gesturing) return;
    const active = this.levels.get(this.activeZ);
    if (!active) return;

    if (active.z !== BACKDROP) {
      const keep = tileRange(this.camera, this.size, active.z, 2);
      for (const [key, tile] of active.tiles) {
        if (tile.x < keep.x0 || tile.x > keep.x1 || tile.y < keep.y0 || tile.y > keep.y1) {
          this.dropTile(tile);
          active.tiles.delete(key);
        }
      }
    }

    const visible = tileRange(this.camera, this.size, active.z, 0);
    for (let x = visible.x0; x <= visible.x1; x++) {
      for (let y = visible.y0; y <= visible.y1; y++) {
        if (!active.tiles.get(`${x}/${y}`)?.done) return;
      }
    }
    for (const [z, level] of this.levels) {
      if (z === active.z || z === BACKDROP) continue;
      for (const tile of level.tiles.values()) this.dropTile(tile);
      level.el.remove();
      this.levels.delete(z);
    }
  }

  /* ---------------------------------- input ---------------------------------- */

  private local(clientX: number, clientY: number) {
    const box = this.container.getBoundingClientRect();
    return { x: clientX - box.left, y: clientY - box.top };
  }

  /** Coasts on after a drag is let go, the way a real map slides under a finger. */
  private fling(samples: Sample[], now: number) {
    const recent = samples.filter((s) => now - s.t < 120);
    if (recent.length < 2) return this.settle();
    const first = recent[0];
    const last = recent[recent.length - 1];
    const elapsed = Math.max(16, last.t - first.t);
    const vx = (last.x - first.x) / elapsed;
    const vy = (last.y - first.y) / elapsed;
    const speed = Math.hypot(vx, vy);
    if (speed < 0.3) return this.settle();
    // Faster flicks coast further, up to a point: nobody wants the map thrown across the country.
    const coast = 170 * Math.min(1, 2.2 / speed);
    const start = this.camera;
    const world = worldSize(start.zoom);
    const to = clampCamera({ x: start.x - (vx * coast) / world, y: start.y - (vy * coast) / world, zoom: start.zoom }, this.limits);
    this.animate((k) => ({ x: start.x + (to.x - start.x) * k, y: start.y + (to.y - start.y) * k, zoom: start.zoom }), 520, to, { byUser: true, easing: easeOut });
  }

  private listen() {
    const { container } = this;
    const add = <K extends keyof HTMLElementEventMap>(type: K, handler: (event: HTMLElementEventMap[K]) => void, options?: AddEventListenerOptions) => {
      container.addEventListener(type, handler, options);
      this.teardown.push(() => container.removeEventListener(type, handler, options));
    };
    const onDraggableMarker = (target: EventTarget | null) => Boolean((target as Element | null)?.closest?.("[data-map-draggable]"));
    const onMarker = (target: EventTarget | null) => Boolean((target as Element | null)?.closest?.(".litemap-marker, .litemap-credit"));

    /* Mouse: drag to move. Listening on the window keeps the drag going when the pointer leaves the map. */
    let releaseDrag: (() => void) | null = null;
    this.teardown.push(() => releaseDrag?.());
    add("pointerdown", (down) => {
      if (down.pointerType === "touch" || down.button !== 0 || onDraggableMarker(down.target)) return;
      releaseDrag?.();
      const origin = { x: down.clientX, y: down.clientY };
      let start: Camera | null = null;
      const samples: Sample[] = [];
      const move = (event: PointerEvent) => {
        const dx = event.clientX - origin.x;
        const dy = event.clientY - origin.y;
        if (!start) {
          // A few pixels of slack, so a click with a slightly unsteady hand is still a click.
          if (Math.hypot(dx, dy) < 4) return;
          this.stop();
          start = this.camera;
          origin.x = event.clientX;
          origin.y = event.clientY;
          this.gesturing = true;
          container.classList.add("is-dragging");
          this.emit("movestart", { byUser: true });
          return;
        }
        const world = worldSize(start.zoom);
        this.apply({ x: start.x - dx / world, y: start.y - dy / world, zoom: start.zoom }, true);
        samples.push({ t: event.timeStamp, x: event.clientX, y: event.clientY });
        if (samples.length > 12) samples.shift();
        this.syncSoon();
      };
      const up = (event: PointerEvent) => {
        releaseDrag?.();
        if (!start) return;
        this.gesturing = false;
        container.classList.remove("is-dragging");
        this.dragEndedAt = event.timeStamp;
        this.fling(samples, event.timeStamp);
      };
      releaseDrag = () => {
        releaseDrag = null;
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
        window.removeEventListener("pointercancel", up);
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
      window.addEventListener("pointercancel", up);
    });

    /* Wheel and trackpad: a whole level at a time, towards the pointer. */
    add(
      "wheel",
      (event) => {
        // On a map inside a scrolling page, the wheel belongs to the page unless Ctrl (or a pinch) says otherwise.
        if (this.options.cooperative && !event.ctrlKey && !event.metaKey) return;
        event.preventDefault();
        const unit = event.deltaMode === 1 ? 40 : event.deltaMode === 2 ? 800 : 1;
        // A trackpad pinch arrives as a stream of small Ctrl+wheel steps.
        this.wheelSum += event.deltaY * unit * (event.ctrlKey ? 5 : 1);
        if (this.wheelTimer) clearTimeout(this.wheelTimer);
        this.wheelTimer = setTimeout(() => (this.wheelSum = 0), 220);
        if (Math.abs(this.wheelSum) < 60) return;
        const direction = this.wheelSum > 0 ? -1 : 1;
        this.wheelSum = 0;
        const at = this.local(event.clientX, event.clientY);
        this.zoomStep(direction, at.x, at.y);
      },
      { passive: false },
    );

    add("dblclick", (event) => {
      if (onMarker(event.target)) return;
      const at = this.local(event.clientX, event.clientY);
      this.zoomStep(event.shiftKey ? -1 : 1, at.x, at.y);
    });

    add("click", (event) => {
      // The click a browser sends at the end of a drag isn't one.
      if (event.timeStamp - this.dragEndedAt < 80) return;
      if ((event.target as Element | null)?.closest?.(".litemap-credit")) return;
      const at = this.local(event.clientX, event.clientY);
      const place = fromScreen(this.camera, this.size, at.x, at.y);
      this.emit("click", { lngLat: fromUnit(place.x, place.y), target: event.target });
    });

    add("keydown", (event) => {
      // Only when the map itself has the focus, not a pin or a button on it.
      if (event.target !== container) return;
      const step = 120;
      if (event.key === "+" || event.key === "=") this.zoomStep(1, this.size.width / 2, this.size.height / 2);
      else if (event.key === "-" || event.key === "_") this.zoomStep(-1, this.size.width / 2, this.size.height / 2);
      else if (event.key === "ArrowLeft") this.panBy(-step, 0, 200);
      else if (event.key === "ArrowRight") this.panBy(step, 0, 200);
      else if (event.key === "ArrowUp") this.panBy(0, -step, 200);
      else if (event.key === "ArrowDown") this.panBy(0, step, 200);
      else return;
      event.preventDefault();
    });

    /* Touch: one finger moves the map, two pinch it. */
    let pan: { x: number; y: number; start: Camera | null; samples: Sample[] } | null = null;
    let pinch: { distance: number; anchor: UnitPoint; zoom: number; last: { x: number; y: number } } | null = null;
    const spread = (touches: TouchList) => {
      const a = this.local(touches[0].clientX, touches[0].clientY);
      const b = this.local(touches[1].clientX, touches[1].clientY);
      return { distance: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)), x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    };
    const beginPan = (touch: Touch) => {
      pan = this.options.cooperative ? null : { x: touch.clientX, y: touch.clientY, start: null, samples: [] };
    };

    add(
      "touchstart",
      (event) => {
        if (onDraggableMarker(event.target)) return;
        if (event.touches.length === 1) {
          beginPan(event.touches[0]);
        } else if (event.touches.length === 2) {
          event.preventDefault();
          this.stop();
          pan = null;
          const now = spread(event.touches);
          pinch = { distance: now.distance, anchor: fromScreen(this.camera, this.size, now.x, now.y), zoom: this.camera.zoom, last: now };
          this.gesturing = true;
          this.emit("movestart", { byUser: true });
        }
      },
      { passive: false },
    );

    add(
      "touchmove",
      (event) => {
        if (pinch && event.touches.length >= 2) {
          event.preventDefault();
          const now = spread(event.touches);
          const zoom = clamp(pinch.zoom + Math.log2(now.distance / pinch.distance), MIN_ZOOM - 0.5, MAX_ZOOM + 0.5);
          const world = worldSize(zoom);
          // Whatever was between the fingers stays between them.
          this.apply({ x: pinch.anchor.x - (now.x - this.size.width / 2) / world, y: pinch.anchor.y - (now.y - this.size.height / 2) / world, zoom }, true);
          pinch.last = now;
          this.syncSoon();
          return;
        }
        if (!pan || event.touches.length !== 1) return;
        const touch = event.touches[0];
        const dx = touch.clientX - pan.x;
        const dy = touch.clientY - pan.y;
        if (!pan.start) {
          if (Math.hypot(dx, dy) < 6) return;
          this.stop();
          pan.start = this.camera;
          pan.x = touch.clientX;
          pan.y = touch.clientY;
          this.gesturing = true;
          this.emit("movestart", { byUser: true });
          return;
        }
        event.preventDefault();
        const world = worldSize(pan.start.zoom);
        this.apply({ x: pan.start.x - dx / world, y: pan.start.y - dy / world, zoom: pan.start.zoom }, true);
        pan.samples.push({ t: event.timeStamp, x: touch.clientX, y: touch.clientY });
        if (pan.samples.length > 12) pan.samples.shift();
        this.syncSoon();
      },
      { passive: false },
    );

    const touchEnd = (event: TouchEvent) => {
      if (pinch) {
        if (event.touches.length >= 2) return;
        const { last } = pinch;
        pinch = null;
        this.gesturing = false;
        this.dragEndedAt = event.timeStamp;
        // Come to rest on the nearest whole level, still centred on where the fingers were.
        const zoom = clamp(snapZoom(this.camera.zoom, "nearest"), MIN_ZOOM, MAX_ZOOM);
        const start = this.camera;
        const to = clampCamera(zoomAround(start, this.size, last.x, last.y, zoom), this.limits);
        this.animate((k) => (k >= 1 ? to : zoomAround(start, this.size, last.x, last.y, start.zoom + (zoom - start.zoom) * k)), 200, to, { byUser: true, easing: easeOut });
        if (event.touches.length === 1) beginPan(event.touches[0]);
        return;
      }
      if (!pan || event.touches.length > 0) return;
      const finished = pan;
      pan = null;
      if (!finished.start) return;
      this.gesturing = false;
      this.dragEndedAt = event.timeStamp;
      this.fling(finished.samples, event.timeStamp);
    };
    add("touchend", touchEnd);
    add("touchcancel", touchEnd);

    const observer = new ResizeObserver(() => {
      const width = container.clientWidth;
      const height = container.clientHeight;
      if (width === this.size.width && height === this.size.height) return;
      this.size = { width, height };
      this.render();
      this.syncTiles();
    });
    observer.observe(container);
    this.teardown.push(() => observer.disconnect());
  }
}

export function createLiteEngine(container: HTMLElement, options: EngineOptions): MapEngine {
  return new LiteMap(container, options);
}
