import { describe, expect, it } from "vitest";
import { clampPan, clampScale, FIT, fitted, ZOOM_MAX, ZOOM_MIN, zoomAt } from "./zoom";

const screen = { width: 400, height: 800 };
const portrait = { width: 591, height: 827 };
const landscape = { width: 1600, height: 900 };

describe("fitting the picture", () => {
  it("contains a portrait picture without cropping it", () => {
    const shown = fitted(portrait, screen);
    expect(shown.width).toBeCloseTo(400);
    expect(shown.height).toBeLessThanOrEqual(800);
  });

  it("contains a landscape picture without cropping it", () => {
    const shown = fitted(landscape, screen);
    expect(shown.width).toBeCloseTo(400);
    expect(shown.height).toBeCloseTo(225);
  });
});

describe("zoom limits", () => {
  it("never shrinks below fitted or past the maximum", () => {
    expect(clampScale(0.2)).toBe(ZOOM_MIN);
    expect(clampScale(99)).toBe(ZOOM_MAX);
  });
});

describe("dragging a zoomed picture", () => {
  it("cannot move a fitted picture at all", () => {
    expect(clampPan({ scale: 1, x: 50, y: -50 }, landscape, screen)).toEqual(FIT);
  });

  it("stops the edge at the edge of the screen", () => {
    // Landscape at 2x: 800 wide on a 400 screen → 200 of room each way.
    const view = clampPan({ scale: 2, x: 999, y: 0 }, landscape, screen);
    expect(view.x).toBeCloseTo(200);
  });

  it("keeps centred an axis that still fits", () => {
    // Landscape at 2x is 450 tall on an 800 screen: nothing to pan vertically.
    expect(clampPan({ scale: 2, x: 0, y: 120 }, landscape, screen).y).toBe(0);
  });
});

describe("zooming about a point", () => {
  it("keeps the point under the fingers where it is", () => {
    const at = { x: 100, y: 0 };
    const view = zoomAt(FIT, 2, at, landscape, screen);
    // The picture point under `at` was at 100 / 1; it must still map to 100.
    expect((at.x - view.x) / view.scale).toBeCloseTo((at.x - FIT.x) / FIT.scale);
  });

  it("zooms about the centre when no point is given", () => {
    expect(zoomAt(FIT, 3, { x: 0, y: 0 }, landscape, screen)).toEqual({ scale: 3, x: 0, y: 0 });
  });
});
