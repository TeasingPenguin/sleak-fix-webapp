import { describe, expect, it } from "vitest";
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
  tileCount,
  tileRange,
  tileUrl,
  tileZoomFor,
  toScreen,
  zoomAround,
  type Camera,
} from "@/components/map/camera";
import { fromUnit, metresPerPixel, toUnit, worldSize } from "@/components/map/mercator";

const SIZE = { width: 1280, height: 800 };
const LONDON = toUnit(-0.1276, 51.5072);
const LIVERPOOL = toUnit(-2.9916, 53.4084);
const at = (place: { x: number; y: number }, zoom: number): Camera => ({ ...place, zoom });

describe("mercator", () => {
  it("round-trips a place", () => {
    const back = fromUnit(LONDON.x, LONDON.y);
    expect(back.lng).toBeCloseTo(-0.1276, 9);
    expect(back.lat).toBeCloseTo(51.5072, 9);
  });

  it("puts Greenwich in the middle and north above south", () => {
    expect(toUnit(0, 0)).toEqual({ x: 0.5, y: 0.5 });
    expect(toUnit(0, 55).y).toBeLessThan(toUnit(0, 50).y);
  });

  it("doubles the world with every zoom level", () => {
    expect(worldSize(0)).toBe(512);
    expect(worldSize(5)).toBe(512 * 32);
  });

  it("knows how much ground a pixel covers", () => {
    // About 78km a pixel at the equator at zoom 0, and half the ground at 60 degrees north.
    expect(metresPerPixel(0, 0)).toBeCloseTo(78_271.5, 0);
    expect(metresPerPixel(60, 0) / metresPerPixel(0, 0)).toBeCloseTo(0.5, 6);
  });
});

describe("screen positions", () => {
  it("draws the camera's own centre in the middle of the view", () => {
    expect(toScreen(at(LONDON, 10), SIZE, LONDON)).toEqual({ x: 640, y: 400 });
  });

  it("goes from place to screen and back", () => {
    const camera = at(LONDON, 11);
    const screen = toScreen(camera, SIZE, LIVERPOOL);
    const back = fromScreen(camera, SIZE, screen.x, screen.y);
    expect(back.x).toBeCloseTo(LIVERPOOL.x, 12);
    expect(back.y).toBeCloseTo(LIVERPOOL.y, 12);
  });

  it("offsets a centre so the place lands beside the middle", () => {
    const centre = centreFor(LONDON, 12, [200, -50]);
    const screen = toScreen({ ...centre, zoom: 12 }, SIZE, LONDON);
    expect(screen.x).toBeCloseTo(840, 6);
    expect(screen.y).toBeCloseTo(350, 6);
  });

  it("zooms around a point without moving what's under it", () => {
    const camera = at(LONDON, 9);
    const under = fromScreen(camera, SIZE, 300, 650);
    const zoomed = zoomAround(camera, SIZE, 300, 650, 12);
    const after = toScreen(zoomed, SIZE, under);
    expect(zoomed.zoom).toBe(12);
    expect(after.x).toBeCloseTo(300, 6);
    expect(after.y).toBeCloseTo(650, 6);
  });
});

describe("snapping to whole zoom levels", () => {
  it("rounds in the direction asked", () => {
    expect(snapZoom(12.3, "up")).toBe(13);
    expect(snapZoom(12.7, "down")).toBe(12);
    expect(snapZoom(12.4, "nearest")).toBe(12);
    expect(snapZoom(12.6, "nearest")).toBe(13);
  });

  it("ignores arithmetic noise either side of a whole level", () => {
    expect(snapZoom(12.000001, "up")).toBe(12);
    expect(snapZoom(11.999999, "down")).toBe(12);
  });
});

describe("framing a box", () => {
  const NORTH: [[number, number], [number, number]] = [
    [-3.03, 53.37],
    [-1.6, 53.85],
  ];

  it("fits the box inside the view", () => {
    const camera = cameraForBounds(NORTH, SIZE);
    const topLeft = toScreen(camera, SIZE, toUnit(-3.03, 53.85));
    const bottomRight = toScreen(camera, SIZE, toUnit(-1.6, 53.37));
    expect(topLeft.x).toBeGreaterThanOrEqual(-0.001);
    expect(topLeft.y).toBeGreaterThanOrEqual(-0.001);
    expect(bottomRight.x).toBeLessThanOrEqual(1280.001);
    expect(bottomRight.y).toBeLessThanOrEqual(800.001);
    // And it's a snug fit: one of the two directions is filled edge to edge.
    const filled = Math.max((bottomRight.x - topLeft.x) / 1280, (bottomRight.y - topLeft.y) / 800);
    expect(filled).toBeCloseTo(1, 6);
  });

  it("keeps the box clear of the padding", () => {
    const padding = { top: 150, right: 70, bottom: 70, left: 470 };
    const camera = cameraForBounds(NORTH, SIZE, { padding });
    const topLeft = toScreen(camera, SIZE, toUnit(-3.03, 53.85));
    const bottomRight = toScreen(camera, SIZE, toUnit(-1.6, 53.37));
    expect(topLeft.x).toBeGreaterThanOrEqual(470 - 0.001);
    expect(topLeft.y).toBeGreaterThanOrEqual(150 - 0.001);
    expect(bottomRight.x).toBeLessThanOrEqual(1280 - 70 + 0.001);
    expect(bottomRight.y).toBeLessThanOrEqual(800 - 70 + 0.001);
    // Centred in the room that's left over.
    expect((topLeft.x + bottomRight.x) / 2).toBeCloseTo((470 + 1210) / 2, 6);
    expect((topLeft.y + bottomRight.y) / 2).toBeCloseTo((150 + 730) / 2, 6);
  });

  it("stops at the closest zoom allowed", () => {
    expect(cameraForBounds(NORTH, SIZE, { maxZoom: 6 }).zoom).toBe(6);
  });

  it("rounds down to a whole level when asked, so everything still fits", () => {
    const exact = cameraForBounds(NORTH, SIZE).zoom;
    const whole = cameraForBounds(NORTH, SIZE, { whole: true }).zoom;
    expect(Number.isInteger(whole)).toBe(true);
    expect(whole).toBe(Math.floor(exact));
  });

  it("copes with a box that is a single point", () => {
    const camera = cameraForBounds(
      [
        [-2.2, 53.4],
        [-2.2, 53.4],
      ],
      SIZE,
      { maxZoom: 14 },
    );
    expect(camera.zoom).toBe(14);
    expect(camera.x).toBeCloseTo(toUnit(-2.2, 53.4).x, 12);
  });
});

describe("limits", () => {
  const limits = limitsFor(
    [
      [-14.5, 47.6],
      [7.5, 62.6],
    ],
    4,
    18,
  );

  it("pulls a camera back inside", () => {
    const paris = toUnit(20, 30);
    const clamped = clampCamera({ ...paris, zoom: 25 }, limits);
    expect(clamped.zoom).toBe(18);
    expect(clamped.x).toBeCloseTo(limits.right, 12);
    expect(clamped.y).toBeCloseTo(limits.bottom, 12);
  });

  it("leaves a camera that is inside alone", () => {
    const camera = at(LONDON, 9);
    expect(clampCamera(camera, limits)).toEqual(camera);
  });

  it("allows some slack on the zoom mid-move", () => {
    expect(clampCamera(at(LONDON, 3), limits, 2).zoom).toBe(3);
    expect(clampCamera(at(LONDON, 1), limits, 2).zoom).toBe(2);
  });
});

describe("camera paths", () => {
  const from = at(LIVERPOOL, 12);
  const to = at(LONDON, 13);

  for (const [name, make] of [
    ["glide", glide],
    ["flight", flight],
  ] as const) {
    it(`${name} starts where the camera is and ends at the destination`, () => {
      const path = make(from, to, SIZE);
      const start = path(0);
      expect(start.x).toBeCloseTo(from.x, 9);
      expect(start.y).toBeCloseTo(from.y, 9);
      expect(start.zoom).toBeCloseTo(from.zoom, 9);
      expect(path(1)).toEqual(to);
    });
  }

  it("glide moves the destination across the screen at a steady pace", () => {
    const path = glide(from, to, SIZE);
    const start = toScreen(from, SIZE, to);
    for (const k of [0.25, 0.5, 0.75]) {
      const seen = toScreen(path(k), SIZE, to);
      expect(seen.x).toBeCloseTo(start.x + (640 - start.x) * k, 6);
      expect(seen.y).toBeCloseTo(start.y + (400 - start.y) * k, 6);
    }
  });

  it("glide with nowhere to go is a plain zoom about the middle", () => {
    const path = glide(at(LONDON, 9), at(LONDON, 11), SIZE);
    expect(path(0.5)).toEqual({ ...LONDON, zoom: 10 });
  });

  it("flight pulls back on a long journey and never overshoots it", () => {
    const path = flight(from, to, SIZE);
    const zooms = [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1].map((k) => path(k).zoom);
    expect(Math.min(...zooms)).toBeLessThan(9);
    // Liverpool to London runs east and south the whole way.
    let previous = path(0);
    for (const k of [0.2, 0.4, 0.6, 0.8, 1]) {
      const now = path(k);
      expect(now.x).toBeGreaterThan(previous.x);
      expect(now.y).toBeGreaterThan(previous.y);
      previous = now;
    }
  });

  it("flight over no distance is just a zoom", () => {
    const path = flight(at(LONDON, 9), at(LONDON, 12), SIZE);
    const half = path(0.5);
    expect(half.x).toBeCloseTo(LONDON.x, 12);
    expect(half.zoom).toBeCloseTo(10.5, 9);
  });

  it("eases in gently and lands softly", () => {
    expect(ease(0)).toBe(0);
    expect(ease(1)).toBe(1);
    expect(ease(0.5)).toBeGreaterThan(0.75);
    const steps = [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1].map(ease);
    for (let i = 1; i < steps.length; i++) expect(steps[i]).toBeGreaterThan(steps[i - 1]);
  });
});

describe("tiles", () => {
  it("draws a 256px tile at its true size on whole zoom levels", () => {
    expect(tileZoomFor(5)).toBe(6);
    expect(tileZoomFor(5.4)).toBe(6);
    expect(tileZoomFor(5.6)).toBe(7);
    // 256 * 2^(z+1) pixels of tiles span the 512 * 2^z pixel world exactly.
    expect(256 * 2 ** tileZoomFor(9)).toBe(worldSize(9));
  });

  it("stays within the levels a server has", () => {
    expect(tileZoomFor(25)).toBe(19);
    expect(tileZoomFor(1, 5)).toBe(5);
  });

  it("covers the whole view and nothing silly", () => {
    const camera = at(LONDON, 10);
    const range = tileRange(camera, SIZE, 11);
    // 1280x800 of 256px tiles: five or six across, four or five down.
    expect(range.x1 - range.x0 + 1).toBeGreaterThanOrEqual(5);
    expect(range.x1 - range.x0 + 1).toBeLessThanOrEqual(6);
    expect(range.y1 - range.y0 + 1).toBeGreaterThanOrEqual(4);
    expect(range.y1 - range.y0 + 1).toBeLessThanOrEqual(5);
    // The corners of the view fall inside the range.
    const n = 2 ** 11;
    const corner = fromScreen(camera, SIZE, 0, 0);
    expect(Math.floor(corner.x * n)).toBe(range.x0);
    expect(Math.floor(corner.y * n)).toBe(range.y0);
    expect(tileCount(tileRange(camera, SIZE, 11, 1))).toBe((range.x1 - range.x0 + 3) * (range.y1 - range.y0 + 3));
  });

  it("never asks for a tile off the edge of the world", () => {
    const range = tileRange({ x: 0.001, y: 0.001, zoom: 2 }, SIZE, 3, 2);
    expect(range.x0).toBe(0);
    expect(range.y0).toBe(0);
    expect(range.x1).toBeLessThanOrEqual(7);
  });

  it("fills in a tile address", () => {
    expect(tileUrl("https://tile.example/{z}/{x}/{y}.png", 7, 63, 42)).toBe("https://tile.example/7/63/42.png");
    expect(tileUrl("https://{s}.tile.example/{z}/{x}/{y}{r}.png", 7, 63, 42, true)).toBe("https://a.tile.example/7/63/42@2x.png");
    expect(tileUrl("https://{s}.tile.example/{z}/{x}/{y}{r}.png", 7, 64, 42)).toBe("https://b.tile.example/7/64/42.png");
  });
});
