/**
 * Deciding which jobs get a pin of their own and which share a stack.
 *
 * Jobs are grouped by how far apart they would be drawn at the *exact* current
 * zoom: two pins closer than `PIN_RADIUS` pixels become one stack, and the
 * moment zooming in puts that much daylight between them they separate. (The
 * usual tile-based clustering works in whole zoom levels, which stacks pins
 * that have plenty of room and lets others overlap in between.)
 */

import { fromUnit, toUnit, WORLD } from "./mercator";

export type Located = { id: string; lat: number; lng: number };

export type JobPinItem<J> = { kind: "job"; key: string; lng: number; lat: number; job: J };

export type StackItem<J> = {
  kind: "cluster";
  key: string;
  lng: number;
  lat: number;
  jobs: J[];
  /** The zoom at which this stack starts to come apart, or null if its jobs share one exact spot. */
  splitZoom: number | null;
};

export type PinItem<J> = JobPinItem<J> | StackItem<J>;

/** Pins closer together than this many screen pixels are drawn as one stack. */
export const PIN_RADIUS = 60;

/** The closest the map zooms in. Jobs that would need more than this to separate never do. */
export const MAX_MAP_ZOOM = 17;

/** A stack whose jobs share a spot (or near enough) and will stay together however far in you go. */
export function isFinalStack(stack: { splitZoom: number | null }): boolean {
  return stack.splitZoom === null || stack.splitZoom > MAX_MAP_ZOOM;
}

/** Pixels between two places on screen at a zoom level. */
export function screenDistance(a: { lat: number; lng: number }, b: { lat: number; lng: number }, zoom: number): number {
  const pa = toUnit(a.lng, a.lat);
  const pb = toUnit(b.lng, b.lat);
  return Math.hypot(pa.x - pb.x, pa.y - pb.y) * WORLD * 2 ** zoom;
}

type Group = { x: number; y: number; members: number[] };

/** One pass: each group swallows every later group within `radius` of it. Returns whether anything merged. */
function mergePass(groups: Group[], radius: number): { groups: Group[]; merged: boolean } {
  // A grid of radius-sized cells means each group is only compared with its neighbours.
  const cells = new Map<string, number[]>();
  const cellOf = (g: Group) => [Math.floor(g.x / radius), Math.floor(g.y / radius)] as const;
  groups.forEach((g, i) => {
    const [cx, cy] = cellOf(g);
    const key = `${cx}:${cy}`;
    const list = cells.get(key);
    if (list) list.push(i);
    else cells.set(key, [i]);
  });

  const taken = new Uint8Array(groups.length);
  const out: Group[] = [];
  let merged = false;
  for (let i = 0; i < groups.length; i++) {
    if (taken[i]) continue;
    taken[i] = 1;
    const seed = groups[i];
    const [cx, cy] = cellOf(seed);
    const absorbed: number[] = [];
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (const j of cells.get(`${cx + dx}:${cy + dy}`) ?? []) {
          if (taken[j]) continue;
          if (Math.hypot(groups[j].x - seed.x, groups[j].y - seed.y) < radius) {
            taken[j] = 1;
            absorbed.push(j);
          }
        }
      }
    }
    if (absorbed.length === 0) {
      out.push(seed);
      continue;
    }
    merged = true;
    // The stack sits at the centre of its jobs, weighted by how many each part holds.
    let weight = seed.members.length;
    let x = seed.x * weight;
    let y = seed.y * weight;
    const members = [...seed.members];
    for (const j of absorbed) {
      const g = groups[j];
      x += g.x * g.members.length;
      y += g.y * g.members.length;
      weight += g.members.length;
      members.push(...g.members);
    }
    out.push({ x: x / weight, y: y / weight, members });
  }
  return { groups: out, merged };
}

/**
 * The pins and stacks to draw for these jobs at this zoom. Nothing it returns
 * is closer than `radius` pixels to anything else it returns, every job is in
 * exactly one item, and the same input always gives the same answer.
 *
 * The order of `jobs` matters in two ways: earlier jobs seed the stacks, and a
 * stack lists its jobs in that order (so its top photo is the first one listed).
 */
export function layoutPins<J extends Located>(jobs: J[], zoom: number, radius = PIN_RADIUS): PinItem<J>[] {
  const scale = WORLD * 2 ** zoom;
  let groups: Group[] = jobs.map((job, i) => {
    const p = toUnit(job.lng, job.lat);
    return { x: p.x * scale, y: p.y * scale, members: [i] };
  });

  // Merging moves a stack to the centre of its jobs, which can bring it within reach of a
  // neighbour, so repeat until a pass changes nothing. It settles in two or three passes.
  for (let pass = 0; pass < 12; pass++) {
    const result = mergePass(groups, radius);
    groups = result.groups;
    if (!result.merged) break;
  }

  return groups.map((group): PinItem<J> => {
    if (group.members.length === 1) {
      const job = jobs[group.members[0]];
      return { kind: "job", key: `j:${job.id}`, lng: job.lng, lat: job.lat, job };
    }
    const members = group.members.sort((a, b) => a - b).map((i) => jobs[i]);
    const at = fromUnit(group.x / scale, group.y / scale);
    return {
      kind: "cluster",
      key: `c:${members.map((m) => m.id).sort().join(",")}`,
      lng: at.lng,
      lat: at.lat,
      jobs: members,
      splitZoom: zoomToSeparate(members, radius),
    };
  });
}

/** The zoom at which the two furthest-apart jobs in a group are a pin's width apart; null if they never are. */
function zoomToSeparate(jobs: Located[], radius: number): number | null {
  let widest = 0;
  for (let i = 0; i < jobs.length; i++) {
    for (let j = i + 1; j < jobs.length; j++) widest = Math.max(widest, screenDistance(jobs[i], jobs[j], 0));
  }
  return widest < 1e-9 ? null : Math.log2((radius * 1.08) / widest);
}

/**
 * How far to zoom in to find a job on the map.
 *
 * `zoom` is the level at which every neighbour that *can* be separated from it
 * has been: just over a pin's width away. `alone` says whether it then has a pin
 * to itself. It won't if another job sits on the same spot (two customers in
 * one postcode, say); those stay stacked at any zoom, and the stack offers a
 * list to choose from instead.
 */
export function zoomToReveal<J extends Located>(jobs: J[], jobId: string, maxZoom = MAX_MAP_ZOOM, radius = PIN_RADIUS): { zoom: number; alone: boolean } | null {
  const job = jobs.find((j) => j.id === jobId);
  if (!job) return null;
  let zoom = 0;
  let alone = true;
  for (const other of jobs) {
    if (other.id === jobId) continue;
    const apart = screenDistance(job, other, 0);
    const needed = apart < 1e-12 ? Infinity : Math.log2((radius * 1.08) / apart);
    if (needed > maxZoom) alone = false;
    else zoom = Math.max(zoom, needed);
  }
  return { zoom, alone };
}

/** Bounding box of some points as `[[west, south], [east, north]]`. */
export function boundsOf(points: { lat: number; lng: number }[]): [[number, number], [number, number]] {
  let west = Infinity;
  let south = Infinity;
  let east = -Infinity;
  let north = -Infinity;
  for (const p of points) {
    west = Math.min(west, p.lng);
    east = Math.max(east, p.lng);
    south = Math.min(south, p.lat);
    north = Math.max(north, p.lat);
  }
  return [
    [west, south],
    [east, north],
  ];
}

/** A circle on the ground as a GeoJSON polygon, for drawing an "about here" area. */
export function circlePolygon(lng: number, lat: number, radiusMetres: number, steps = 72): GeoJSON.Feature<GeoJSON.Polygon> {
  const ring: [number, number][] = [];
  const dLat = radiusMetres / 111_320;
  const dLng = radiusMetres / (111_320 * Math.cos((lat * Math.PI) / 180));
  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * 2 * Math.PI;
    ring.push([lng + Math.cos(a) * dLng, lat + Math.sin(a) * dLat]);
  }
  return { type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: [ring] } };
}
