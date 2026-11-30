/**
 * Where the floating vocabulary button sits, as pure arithmetic.
 *
 * The button can be dragged anywhere; let go, it slides to the **nearer side**
 * and keeps its height, the way a phone's floating assistant does — a button
 * left in the middle of the screen covers the very thing you are reading.
 *
 * Stored as a side and a **fraction** of the usable height rather than as
 * pixels, so it lands in the same place after a rotation or on another window
 * size instead of off the bottom of a shorter screen.
 */
export type FabSide = "left" | "right";
export interface FabPosition {
  side: FabSide;
  /** 0 is the top of the usable band, 1 the bottom. */
  y: number;
}

export interface FabBounds {
  /** The app column's edges — on a desktop the app is a centred phone-width
   *  column, and a button parked at the window's edge is outside the app. */
  left: number;
  right: number;
  /** Top of the usable band: below the status bar. */
  top: number;
  /** Bottom of the usable band: above the tab bar. */
  bottom: number;
  /** The button's own diameter. */
  size: number;
  /** Gap kept from the edges. */
  margin: number;
}

/** Bottom-right, just above the tab bar: where a floating action button lives. */
export const DEFAULT_FAB_POSITION: FabPosition = { side: "right", y: 1 };

/** Under this many pixels of travel, a press is a tap rather than a drag. A
 *  finger never lands perfectly still, and a tap that wobbled is still a tap. */
export const TAP_SLOP_PX = 6;

export function isTap(dx: number, dy: number): boolean {
  return Math.hypot(dx, dy) < TAP_SLOP_PX;
}

export const clamp = (value: number, min: number, max: number) =>
  Math.min(Math.max(value, min), Math.max(min, max));

/** The button's top-left corner, in pixels, for a stored position. */
export function toPixels(position: FabPosition, b: FabBounds): { x: number; y: number } {
  const x = position.side === "left" ? b.left + b.margin : b.right - b.size - b.margin;
  const span = b.bottom - b.top - b.size;
  return { x, y: b.top + clamp(position.y, 0, 1) * Math.max(span, 0) };
}

/** Keeps a corner being dragged inside the screen and above the tab bar. */
export function clampDrag(x: number, y: number, b: FabBounds): { x: number; y: number } {
  return {
    x: clamp(x, b.left + b.margin, b.right - b.size - b.margin),
    y: clamp(y, b.top, b.bottom - b.size),
  };
}

/**
 * Where a released button settles: the side its **centre** is nearer to, at
 * the height it was let go — clamped, so a throw past the tab bar lands just
 * above it.
 */
export function snapToEdge(x: number, y: number, b: FabBounds): FabPosition {
  const centre = x + b.size / 2;
  const span = b.bottom - b.top - b.size;
  const top = clamp(y, b.top, b.bottom - b.size);
  return {
    side: centre < (b.left + b.right) / 2 ? "left" : "right",
    y: span > 0 ? (top - b.top) / span : 1,
  };
}

/**
 * The usable band, measured from the page.
 *
 * The floor is the highest element marked `data-fab-floor` — the tab bar
 * everywhere, and the puzzle board's buy bar on that screen, so the button
 * never parks on top of the Unlock button. The sides are the app column.
 */
export function measureBounds(size: number, margin: number): FabBounds {
  const column = document.querySelector("main")?.getBoundingClientRect();
  const floors = Array.from(
    document.querySelectorAll("[data-fab-floor]"),
    (el) => el.getBoundingClientRect().top,
  ).filter((top) => top > 0);
  return {
    left: column?.left ?? 0,
    right: column && column.width > 0 ? column.right : window.innerWidth,
    top: margin,
    bottom: floors.length > 0 ? Math.min(...floors) : window.innerHeight,
    size,
    margin,
  };
}

const STORAGE_KEY = "sc_fab_position";

export function loadFabPosition(): FabPosition {
  try {
    const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null") as unknown;
    if (
      parsed &&
      typeof parsed === "object" &&
      "side" in parsed &&
      "y" in parsed &&
      (parsed.side === "left" || parsed.side === "right") &&
      typeof parsed.y === "number" &&
      Number.isFinite(parsed.y)
    ) {
      return { side: parsed.side, y: clamp(parsed.y, 0, 1) };
    }
  } catch {
    // Unreadable or unavailable: the default, never an exception.
  }
  return DEFAULT_FAB_POSITION;
}

export function saveFabPosition(position: FabPosition): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(position));
  } catch {
    // Not remembered on this device; it still sits where it was dropped.
  }
}
