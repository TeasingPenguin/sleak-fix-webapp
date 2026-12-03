import type { StyleSpecification } from "maplibre-gl";

/**
 * The basemap: OpenFreeMap's free vector tiles, drawn with their "Positron"
 * style and recoloured to sit under our UI. No API key, no usage cap.
 *
 * Point `NEXT_PUBLIC_MAP_STYLE_URL` at any MapLibre style JSON (MapTiler,
 * Stadia, your own) to swap it out. Styles we don't recognise are used as-is.
 */
const STYLE_URL = process.env.NEXT_PUBLIC_MAP_STYLE_URL || "https://tiles.openfreemap.org/styles/positron";

export const MAP_COLORS = {
  land: "#f1efe9",
  water: "#c9dcea",
  green: "#dde8d0",
  wood: "#d3e2c5",
  built: "#eae7e0",
  building: "#e2ded5",
  road: "#ffffff",
  roadCasing: "#dad6cc",
  motorway: "#fbe7c2",
  motorwayCasing: "#e8cf9e",
  rail: "#d2cec5",
  boundary: "#b3aea3",
  label: "#34343a",
  labelSoft: "#6b6b74",
  labelWater: "#5f86a6",
  halo: "rgba(255,255,255,0.9)",
} as const;

type Layer = StyleSpecification["layers"][number];

function paint(layer: Layer, values: Record<string, unknown>): void {
  (layer as { paint?: Record<string, unknown> }).paint = { ...(layer as { paint?: Record<string, unknown> }).paint, ...values };
}

/** Recolours Positron's layers by id. Layers it doesn't mention keep their look. */
function applyTheme(style: StyleSpecification): StyleSpecification {
  const c = MAP_COLORS;
  const layers = style.layers
    // North-American road shields and airport labels are noise on a UK jobs map.
    .filter((layer) => !/^(highway-shield|road_shield|airport)/.test(layer.id))
    .map((source) => {
      const layer = structuredClone(source);
      const id = layer.id;
      if (layer.type === "background") paint(layer, { "background-color": c.land });
      else if (id === "water") paint(layer, { "fill-color": c.water, "fill-antialias": true });
      else if (id === "waterway") paint(layer, { "line-color": c.water });
      else if (id === "park") paint(layer, { "fill-color": c.green });
      else if (id === "landcover_wood") paint(layer, { "fill-color": c.wood, "fill-opacity": 0.7 });
      else if (id === "landuse_residential") paint(layer, { "fill-color": c.built });
      else if (id === "building") paint(layer, { "fill-color": c.building, "fill-outline-color": "#d6d1c6" });
      else if (/^road_(area_)?pier/.test(id)) paint(layer, layer.type === "fill" ? { "fill-color": c.land } : { "line-color": c.land });
      else if (/motorway.*casing/.test(id)) paint(layer, { "line-color": c.motorwayCasing });
      else if (/motorway.*(inner|subtle)/.test(id)) paint(layer, { "line-color": c.motorway });
      else if (/major_casing/.test(id)) paint(layer, { "line-color": c.roadCasing });
      else if (/major_(inner|subtle)/.test(id)) paint(layer, { "line-color": c.road });
      else if (id === "highway_minor" || id === "highway_path") paint(layer, { "line-color": id === "highway_path" ? "#f7f5f0" : c.road });
      else if (/^railway/.test(id) && !/dashline/.test(id)) paint(layer, { "line-color": c.rail });
      else if (/^boundary/.test(id)) paint(layer, { "line-color": c.boundary });
      else if (layer.type === "symbol") {
        if (/water/.test(id)) paint(layer, { "text-color": c.labelWater, "text-halo-color": "rgba(255,255,255,0.6)" });
        else if (/country|state/.test(id)) paint(layer, { "text-color": c.labelSoft, "text-halo-color": c.halo, "text-halo-width": 1.2 });
        else if (/^label_(city|town|village|other)/.test(id)) paint(layer, { "text-color": c.label, "text-halo-color": c.halo, "text-halo-width": 1.4, "text-halo-blur": 0.5 });
        else paint(layer, { "text-color": c.labelSoft, "text-halo-color": c.halo });
      }
      // Zoomed right out, the road network is clutter behind the pins: let it fade in as you get closer.
      if (layer.type === "line" && /highway|motorway/.test(id)) {
        paint(layer, { "line-opacity": ["interpolate", ["linear"], ["zoom"], 5, 0.28, 7.5, 0.7, 9, 1] });
      }
      return layer;
    });
  return { ...style, layers };
}

/** A blank canvas in the land colour, so pins still have something to sit on when tiles can't be reached. */
export const OFFLINE_STYLE: StyleSpecification = {
  version: 8,
  sources: {},
  layers: [{ id: "background", type: "background", paint: { "background-color": MAP_COLORS.land } }],
};

export type Basemap = { style: StyleSpecification; offline: boolean };

let cached: Promise<Basemap> | null = null;

/**
 * Fetches and themes the basemap style once per page load. If the style
 * can't be fetched in time the map still starts, on a plain background.
 */
export function loadBasemap(): Promise<Basemap> {
  cached ??= (async (): Promise<Basemap> => {
    try {
      const response = await fetch(STYLE_URL, { signal: AbortSignal.timeout(8000) });
      if (!response.ok) throw new Error(`style ${response.status}`);
      const style = (await response.json()) as StyleSpecification;
      const isPositron = style.layers.some((l) => l.id === "highway_major_inner") && style.layers.some((l) => l.id === "label_city");
      return { style: isPositron ? applyTheme(style) : style, offline: false };
    } catch {
      // Let the next page load try again rather than remembering the failure.
      cached = null;
      return { style: OFFLINE_STYLE, offline: true };
    }
  })();
  return cached;
}
