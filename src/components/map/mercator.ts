/**
 * Web Mercator, the projection every web map uses.
 *
 * A place is a point on the "unit square": x runs 0 to 1 from the date line
 * eastwards, y runs 0 to 1 from the top of the map southwards. At zoom `z`
 * that square is `WORLD * 2^z` pixels across.
 */

/** MapLibre's world is 512 pixels wide at zoom 0 and doubles with every level. */
export const WORLD = 512;

/** Metres round the equator. */
const EARTH = 40_075_016.686;

export type UnitPoint = { x: number; y: number };

/** Longitude and latitude as a position on the unit square. */
export function toUnit(lng: number, lat: number): UnitPoint {
  const sin = Math.sin((Math.max(-85, Math.min(85, lat)) * Math.PI) / 180);
  return { x: (lng + 180) / 360, y: 0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI) };
}

export function fromUnit(x: number, y: number): { lng: number; lat: number } {
  return { lng: x * 360 - 180, lat: (Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180) / Math.PI };
}

/** How many pixels wide the whole world is at a zoom level. */
export function worldSize(zoom: number): number {
  return WORLD * 2 ** zoom;
}

/** How many metres one screen pixel covers at this latitude and zoom. */
export function metresPerPixel(lat: number, zoom: number): number {
  return (EARTH * Math.cos((lat * Math.PI) / 180)) / worldSize(zoom);
}
