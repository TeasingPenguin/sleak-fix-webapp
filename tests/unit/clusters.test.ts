import { describe, expect, it } from "vitest";
import { boundsOf, circlePolygon, isFinalStack, layoutPins, MAX_MAP_ZOOM, PIN_RADIUS, screenDistance, zoomToReveal, type PinItem } from "@/components/map/clusters";

type Job = { id: string; lat: number; lng: number };

/** The demo jobs' real positions. */
const LONDON: Job = { id: "london", lat: 51.466406, lng: -0.135295 };
const BLACKPOOL: Job = { id: "blackpool", lat: 53.851789, lng: -3.031455 };
const MANCHESTER: Job = { id: "manchester", lat: 53.438369, lng: -2.287706 };
const LEEDS: Job = { id: "leeds", lat: 53.828356, lng: -1.603541 };
const ALLERTON: Job = { id: "liverpool-allerton", lat: 53.368613, lng: -2.905255 };
const ANFIELD: Job = { id: "liverpool-anfield", lat: 53.431328, lng: -2.964986 };
const DEMO = [MANCHESTER, ALLERTON, LEEDS, BLACKPOOL, ANFIELD, LONDON];

const describeLayout = (pins: PinItem<Job>[]) =>
  pins
    .map((p) => (p.kind === "job" ? p.job.id : `[${p.jobs.map((j) => j.id).join("+")}]`))
    .sort()
    .join(" ");

const idsIn = (pins: PinItem<Job>[]) => pins.flatMap((p) => (p.kind === "job" ? [p.job.id] : p.jobs.map((j) => j.id))).sort();

function scatter(count: number, seed: number): Job[] {
  // A small deterministic generator, so a failure can be reproduced.
  let state = seed;
  const next = () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
  return Array.from({ length: count }, (_, i) => ({ id: `j${i}`, lat: 50.5 + next() * 5, lng: -5 + next() * 6 }));
}

describe("grouping pins", () => {
  it("at the opening view shows four cities on their own and Liverpool's two as one stack", () => {
    // Roughly where a laptop screen lands once the map has framed the demo jobs.
    for (const zoom of [6.3, 6.4, 6.57, 6.8, 7]) {
      expect(describeLayout(layoutPins(DEMO, zoom)), `zoom ${zoom}`).toBe("[liverpool-allerton+liverpool-anfield] blackpool leeds london manchester");
    }
  });

  it("zoomed right out, gathers the north-west together; zoomed in, gives every job its own pin", () => {
    expect(describeLayout(layoutPins(DEMO, 4.7))).toBe("[manchester+liverpool-allerton+leeds+blackpool+liverpool-anfield] london");
    expect(layoutPins(DEMO, 9.5).every((p) => p.kind === "job")).toBe(true);
    expect(layoutPins(DEMO, 15)).toHaveLength(6);
  });

  it("separates the Liverpool pair at the zoom where they are a pin's width apart, and not before", () => {
    const apart = Math.log2(PIN_RADIUS / screenDistance(ALLERTON, ANFIELD, 0));
    // They are about four miles apart, which is a pin's width at roughly zoom 8.4.
    expect(apart).toBeGreaterThan(8);
    expect(apart).toBeLessThan(9);
    expect(layoutPins([ALLERTON, ANFIELD], apart - 0.02)).toHaveLength(1);
    expect(layoutPins([ALLERTON, ANFIELD], apart + 0.02)).toHaveLength(2);
  });

  it("never draws two things closer together than a pin's width", () => {
    for (const seed of [1, 7, 42]) {
      const jobs = scatter(400, seed);
      for (const zoom of [5, 6.35, 7.9, 9.15, 11]) {
        const pins = layoutPins(jobs, zoom);
        let closest = Infinity;
        for (let a = 0; a < pins.length; a++) {
          for (let b = a + 1; b < pins.length; b++) closest = Math.min(closest, screenDistance(pins[a], pins[b], zoom));
        }
        expect(closest, `seed ${seed}, zoom ${zoom}`).toBeGreaterThanOrEqual(PIN_RADIUS - 1e-6);
      }
    }
  });

  it("puts every job in exactly one pin or stack", () => {
    const jobs = scatter(300, 3);
    for (const zoom of [4.5, 6, 8.25, 12]) {
      expect(idsIn(layoutPins(jobs, zoom))).toEqual(jobs.map((j) => j.id).sort());
    }
  });

  it("gives the same answer every time, and names a stack by its members", () => {
    const jobs = scatter(120, 9);
    const first = layoutPins(jobs, 6.4);
    const again = layoutPins(jobs, 6.4);
    expect(again.map((p) => p.key)).toEqual(first.map((p) => p.key));
    const stack = layoutPins([ALLERTON, ANFIELD], 7)[0];
    expect(stack.key).toBe("c:liverpool-allerton,liverpool-anfield");
    // The same two jobs listed the other way round are the same stack.
    expect(layoutPins([ANFIELD, ALLERTON], 7)[0].key).toBe(stack.key);
  });

  it("lists a stack's jobs in the order they were given, so its top photo is the first job listed", () => {
    const [stack] = layoutPins([ANFIELD, ALLERTON], 7);
    expect(stack.kind === "cluster" && stack.jobs.map((j) => j.id)).toEqual(["liverpool-anfield", "liverpool-allerton"]);
  });

  it("places a stack between its jobs", () => {
    const [stack] = layoutPins([ALLERTON, ANFIELD], 7);
    expect(stack.lat).toBeGreaterThan(Math.min(ALLERTON.lat, ANFIELD.lat));
    expect(stack.lat).toBeLessThan(Math.max(ALLERTON.lat, ANFIELD.lat));
    expect(stack.lng).toBeGreaterThan(Math.min(ALLERTON.lng, ANFIELD.lng));
    expect(stack.lng).toBeLessThan(Math.max(ALLERTON.lng, ANFIELD.lng));
  });

  it("handles no jobs, one job, and jobs on the very same spot", () => {
    expect(layoutPins([], 6)).toEqual([]);
    expect(layoutPins([LEEDS], 3)).toHaveLength(1);

    const twins = [
      { id: "a", lat: 53.4, lng: -2.2 },
      { id: "b", lat: 53.4, lng: -2.2 },
    ];
    const [stack] = layoutPins(twins, 17);
    expect(stack.kind).toBe("cluster");
    // No amount of zooming will part them, and the layout says so.
    expect(stack.kind === "cluster" && stack.splitZoom).toBeNull();
  });

  it("stays quick with a couple of thousand jobs", () => {
    const jobs = scatter(2000, 5);
    const started = performance.now();
    for (const zoom of [5, 6.5, 8, 10]) layoutPins(jobs, zoom);
    expect(performance.now() - started).toBeLessThan(400);
  });
});

describe("finding a job inside a stack", () => {
  const hasOwnPin = (jobs: Job[], id: string, zoom: number) => layoutPins(jobs, zoom).some((p) => p.kind === "job" && p.job.id === id);

  it("works out how far to zoom for a job to stand alone", () => {
    const reveal = zoomToReveal(DEMO, ALLERTON.id)!;
    expect(reveal.alone).toBe(true);
    expect(hasOwnPin(DEMO, ALLERTON.id, reveal.zoom + 0.01)).toBe(true);
    expect(hasOwnPin(DEMO, ALLERTON.id, reveal.zoom - 0.3)).toBe(false);
    // London has nobody near it, so it needs hardly any zoom at all.
    expect(zoomToReveal(DEMO, LONDON.id)!.zoom).toBeLessThan(5.5);
  });

  it("for jobs sharing a spot, zooms until the pair stands clear of everyone else, and says they stay together", () => {
    // Two customers in the same postcode, and a third job a few streets away.
    const twins = [
      { id: "a", lat: 53.4, lng: -2.2 },
      { id: "b", lat: 53.4, lng: -2.2 },
      { id: "near", lat: 53.403, lng: -2.2 },
      LEEDS,
    ];
    const reveal = zoomToReveal(twins, "a")!;
    expect(reveal.alone).toBe(false);
    expect(reveal.zoom).toBeGreaterThan(10);
    expect(reveal.zoom).toBeLessThan(MAX_MAP_ZOOM);

    // At that zoom the twins are a stack of exactly two, which nothing will ever split.
    const pins = layoutPins(twins, reveal.zoom + 0.25);
    const stack = pins.find((p) => p.kind === "cluster");
    expect(stack?.kind === "cluster" && stack.jobs.map((j) => j.id)).toEqual(["a", "b"]);
    expect(stack?.kind === "cluster" && isFinalStack(stack)).toBe(true);
    // The job down the road has its own pin by then.
    expect(pins.some((p) => p.kind === "job" && p.job.id === "near")).toBe(true);
  });

  it("treats jobs a couple of metres apart like jobs on the same spot", () => {
    const neighbours = [
      { id: "a", lat: 53.4, lng: -2.2 },
      { id: "b", lat: 53.40001, lng: -2.2 },
    ];
    expect(zoomToReveal(neighbours, "a")).toEqual({ zoom: 0, alone: false });
    const [stack] = layoutPins(neighbours, MAX_MAP_ZOOM);
    expect(stack.kind === "cluster" && isFinalStack(stack)).toBe(true);
    // Whereas the Liverpool pair, miles apart, is a stack that will split.
    const [liverpool] = layoutPins([ALLERTON, ANFIELD], 7);
    expect(liverpool.kind === "cluster" && isFinalStack(liverpool)).toBe(false);
  });

  it("copes with a job that isn't there, or is the only one", () => {
    expect(zoomToReveal(DEMO, "missing")).toBeNull();
    expect(zoomToReveal([LEEDS], LEEDS.id)).toEqual({ zoom: 0, alone: true });
  });

  it("tells a stack when it will come apart", () => {
    const [stack] = layoutPins([ALLERTON, ANFIELD], 7);
    const split = stack.kind === "cluster" ? stack.splitZoom! : 0;
    expect(layoutPins([ALLERTON, ANFIELD], split)).toHaveLength(2);
    expect(layoutPins([ALLERTON, ANFIELD], split - 0.3)).toHaveLength(1);
  });
});

describe("map geometry helpers", () => {
  it("measures screen distance: doubling with each zoom level", () => {
    const at6 = screenDistance(MANCHESTER, LEEDS, 6);
    expect(screenDistance(MANCHESTER, LEEDS, 7)).toBeCloseTo(at6 * 2, 6);
    // Manchester to Leeds is about 58 km, which is roughly 80 px at zoom 6 this far north.
    expect(at6).toBeGreaterThan(60);
    expect(at6).toBeLessThan(100);
    expect(screenDistance(LEEDS, LEEDS, 10)).toBe(0);
  });

  it("finds the box around a set of points", () => {
    expect(boundsOf([LONDON, BLACKPOOL, LEEDS])).toEqual([
      [BLACKPOOL.lng, LONDON.lat],
      [LONDON.lng, BLACKPOOL.lat],
    ]);
  });

  it("draws a closed circle of the right size on the ground", () => {
    const circle = circlePolygon(-2.2, 53.4, 460, 36);
    const ring = circle.geometry.coordinates[0];
    expect(ring).toHaveLength(37);
    expect(ring[0][0]).toBeCloseTo(ring[36][0], 9);
    expect(ring[0][1]).toBeCloseTo(ring[36][1], 9);
    // Due north of the centre, 460 m is about 0.00413 degrees of latitude.
    const north = Math.max(...ring.map((p) => p[1]));
    expect(north - 53.4).toBeCloseTo(460 / 111_320, 5);
  });
});
