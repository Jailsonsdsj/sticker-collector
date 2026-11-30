import { beforeEach, describe, expect, it } from "vitest";
import {
  clampDrag,
  DEFAULT_FAB_POSITION,
  type FabBounds,
  isTap,
  loadFabPosition,
  saveFabPosition,
  snapToEdge,
  toPixels,
} from "./fabPosition";

// A 390px phone: tab bar floor at 760, a 56px button, 16px from the edges.
const phone: FabBounds = { left: 0, right: 390, top: 16, bottom: 760, size: 56, margin: 16 };

describe("a press or a drag", () => {
  it("counts a wobble as a tap — no finger lands perfectly still", () => {
    expect(isTap(3, 2)).toBe(true);
  });

  it("counts real travel as a drag, in any direction", () => {
    expect(isTap(0, 10)).toBe(false);
    expect(isTap(-8, 0)).toBe(false);
  });
});

describe("where it sits", () => {
  it("starts bottom-right, just above the tab bar", () => {
    expect(toPixels(DEFAULT_FAB_POSITION, phone)).toEqual({ x: 390 - 56 - 16, y: 760 - 56 });
  });

  it("stays inside the app column on a desktop, not at the window's edge", () => {
    const desktop = { ...phone, left: 500, right: 930 };
    expect(toPixels({ side: "left", y: 0 }, desktop).x).toBe(516);
    expect(toPixels({ side: "right", y: 0 }, desktop).x).toBe(930 - 56 - 16);
  });
});

describe("dragging it", () => {
  it("cannot be dragged under the tab bar or off the screen", () => {
    expect(clampDrag(-100, 2000, phone)).toEqual({ x: 16, y: 760 - 56 });
    expect(clampDrag(1000, -50, phone)).toEqual({ x: 390 - 56 - 16, y: 16 });
  });
});

describe("letting go", () => {
  it("slides to the nearer side, keeping its height", () => {
    const dropped = snapToEdge(100, 300, phone);
    expect(dropped.side).toBe("left");
    expect(toPixels(dropped, phone).y).toBeCloseTo(300);
  });

  it("decides by the button's centre, not its corner", () => {
    // Corner at 170 is left of 195, but the centre (198) is past the middle.
    expect(snapToEdge(170, 300, phone).side).toBe("right");
  });

  it("lands just above the floor when thrown past it", () => {
    expect(snapToEdge(300, 5000, phone)).toEqual({ side: "right", y: 1 });
  });

  it("keeps its place on a screen of another size, being a fraction", () => {
    const dropped = snapToEdge(300, 360, phone); // halfway: 16 + (760 - 16 - 56) / 2
    const tablet = { ...phone, right: 820, bottom: 1100 };
    expect(toPixels(dropped, tablet).y).toBeCloseTo(16 + 0.5 * (1100 - 16 - 56));
  });
});

describe("remembering where it was left", () => {
  beforeEach(() => localStorage.clear());

  it("comes back where it was dropped", () => {
    saveFabPosition({ side: "left", y: 0.25 });
    expect(loadFabPosition()).toEqual({ side: "left", y: 0.25 });
  });

  it("falls back to the corner on anything unreadable", () => {
    localStorage.setItem("sc_fab_position", "{not json");
    expect(loadFabPosition()).toEqual(DEFAULT_FAB_POSITION);
    localStorage.setItem("sc_fab_position", JSON.stringify({ side: "top", y: 0.5 }));
    expect(loadFabPosition()).toEqual(DEFAULT_FAB_POSITION);
  });
});
