import type * as MapLibre from "maplibre-gl";
import { loadBasemap, type Basemap } from "./basemap";
import { circlePolygon } from "./clusters";
import { UK_BOUNDS, type EngineOptions, type MapEngine, type MapEvents } from "./engine";

/**
 * The full map: MapLibre drawing vector tiles with WebGL.
 *
 * `loadGl()` fetches MapLibre (over a megabyte, so only when it's wanted) and
 * the basemap style. `create()` then builds the map, and throws if the browser
 * turns out not to have WebGL2 after all.
 */

type Lib = typeof MapLibre;

let workerConfigured = false;

const AREA = "approx-area";
const NO_AREA: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };

/** Runs `fn` once the style can take sources and layers, which may be a moment after the map exists. */
function whenStyleReady(map: MapLibre.Map, fn: () => void): () => void {
  if (map.isStyleLoaded()) {
    fn();
    return () => {};
  }
  let done = false;
  const run = () => {
    if (done || !map.isStyleLoaded()) return;
    done = true;
    map.off("styledata", run);
    map.off("idle", run);
    fn();
  };
  map.on("styledata", run);
  map.on("idle", run);
  return () => {
    done = true;
    map.off("styledata", run);
    map.off("idle", run);
  };
}

function create(lib: Lib, basemap: Basemap, container: HTMLElement, options: EngineOptions): MapEngine {
  const map = new lib.Map({
    container,
    style: basemap.style,
    center: options.center,
    zoom: options.zoom,
    minZoom: 4.2,
    maxZoom: 17.5,
    maxBounds: UK_BOUNDS,
    attributionControl: false,
    // A flat, north-up map: nothing to get lost in.
    dragRotate: false,
    pitchWithRotate: false,
    touchPitch: false,
    renderWorldCopies: false,
    cooperativeGestures: options.cooperative,
    fadeDuration: 180,
  });
  map.touchZoomRotate.disableRotation();
  map.keyboard.disableRotation();
  map.addControl(new lib.AttributionControl({ compact: true }), "bottom-right");
  if (basemap.offline) options.onBackground?.(false);

  let cancelArea = () => {};

  return {
    kind: "gl",
    getZoom: () => map.getZoom(),
    getContainer: () => map.getContainer(),
    project: (lng, lat) => {
      const point = map.project([lng, lat]);
      return { x: point.x, y: point.y };
    },
    easeTo: (move) => void map.easeTo(move),
    flyTo: (move) => void map.flyTo(move),
    panBy: (dx, dy, duration) => void map.panBy([dx, dy], { duration }),
    fitBounds: (bounds, { padding, maxZoom, duration }) => void map.fitBounds(bounds, { padding, maxZoom, duration, linear: false }),
    zoomForBounds: (bounds, { padding, maxZoom }) => map.cameraForBounds(bounds, { padding, maxZoom })?.zoom ?? null,

    on: (type, handler) => {
      if (type === "zoom") {
        const listener = handler as MapEvents["zoom"];
        map.on("zoom", listener);
        return () => void map.off("zoom", listener);
      }
      if (type === "movestart") {
        // Drags, pinches and wheel zooms carry the browser event that caused them; our own camera moves don't.
        const listener = (event: { originalEvent?: unknown }) => (handler as MapEvents["movestart"])({ byUser: Boolean(event.originalEvent) });
        map.on("movestart", listener);
        return () => void map.off("movestart", listener);
      }
      const listener = (event: MapLibre.MapMouseEvent) =>
        (handler as MapEvents["click"])({ lngLat: { lng: event.lngLat.lng, lat: event.lngLat.lat }, target: event.originalEvent.target });
      map.on("click", listener);
      return () => void map.off("click", listener);
    },

    setArea: (area) => {
      cancelArea();
      cancelArea = whenStyleReady(map, () => {
        const data: GeoJSON.FeatureCollection = area ? { type: "FeatureCollection", features: [circlePolygon(area.lng, area.lat, area.radiusMetres)] } : NO_AREA;
        const source = map.getSource(AREA) as MapLibre.GeoJSONSource | undefined;
        if (source) {
          source.setData(data);
          return;
        }
        map.addSource(AREA, { type: "geojson", data });
        map.addLayer({ id: `${AREA}-fill`, type: "fill", source: AREA, paint: { "fill-color": "#f39a2b", "fill-opacity": 0.14 } });
        map.addLayer({
          id: `${AREA}-line`,
          type: "line",
          source: AREA,
          paint: { "line-color": "#e07b12", "line-width": 1.5, "line-opacity": 0.7, "line-dasharray": [2, 2] },
        });
      });
    },

    addMarker: ({ element, anchor, offsetY, draggable, onDragEnd }) => {
      const marker = new lib.Marker({ element, anchor, offset: [0, offsetY], draggable });
      marker.setLngLat([0, 0]).addTo(map);
      if (draggable) {
        marker.on("dragend", () => {
          const position = marker.getLngLat();
          onDragEnd?.({ lng: position.lng, lat: position.lat });
        });
      }
      return {
        getElement: () => marker.getElement(),
        setLngLat: (lng, lat) => void marker.setLngLat([lng, lat]),
        remove: () => void marker.remove(),
      };
    },

    remove: () => {
      cancelArea();
      map.remove();
    },
  };
}

export async function loadGl(): Promise<(container: HTMLElement, options: EngineOptions) => MapEngine> {
  const [lib, basemap] = await Promise.all([import("maplibre-gl"), loadBasemap()]);
  if (!workerConfigured) {
    // Served from /public by scripts/prepare.mjs; the version keeps browsers from reusing an old one.
    lib.setWorkerUrl(`/vendor/maplibre-gl-worker.mjs?v=${lib.getVersion()}`);
    workerConfigured = true;
  }
  return (container, options) => create(lib, basemap, container, options);
}
