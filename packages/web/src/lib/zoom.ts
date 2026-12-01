/**
 * The arithmetic of the full-size image view: how far it may zoom, where a
 * pinch pivots, and how far a zoomed picture may be dragged.
 *
 * Kept out of the component for the same reason the swipe rules are: these are
 * decisions, and decisions are easier to prove without a simulated finger.
 *
 * Coordinates are relative to the CENTRE of the viewport, because that is the
 * transform origin of the picture — at scale 1 and offset 0 it is centred.
 */

export interface ZoomView {
  scale: number;
  x: number;
  y: number;
}

export interface Box {
  width: number;
  height: number;
}

/** Fitted to the screen: the whole picture, centred. */
export const FIT: ZoomView = { scale: 1, x: 0, y: 0 };

export const ZOOM_MIN = 1;
export const ZOOM_MAX = 6;
/** One press of a zoom button, and what a double tap jumps to. */
export const ZOOM_STEP = 1.5;
export const ZOOM_DOUBLE_TAP = 2.5;

export function clampScale(scale: number): number {
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, scale));
}

/** The size the picture is drawn at when fitted: contained, never cropped. */
export function fitted(content: Box, viewport: Box): Box {
  if (content.width <= 0 || content.height <= 0) return viewport;
  const ratio = Math.min(viewport.width / content.width, viewport.height / content.height);
  return { width: content.width * ratio, height: content.height * ratio };
}

/**
 * Keeps a zoomed picture covering the screen it can cover.
 *
 * An axis on which the zoomed picture is still narrower than the screen is
 * centred; otherwise its edge may come to the screen's edge but not past it —
 * dragging a picture off into blackness is never what anyone meant.
 */
export function clampPan(view: ZoomView, content: Box, viewport: Box): ZoomView {
  const shown = fitted(content, viewport);
  const limitX = Math.max(0, (shown.width * view.scale - viewport.width) / 2);
  const limitY = Math.max(0, (shown.height * view.scale - viewport.height) / 2);
  // `+ 0` turns a clamped -0 into 0, so a fitted view is exactly FIT.
  return {
    scale: view.scale,
    x: Math.min(limitX, Math.max(-limitX, view.x)) + 0,
    y: Math.min(limitY, Math.max(-limitY, view.y)) + 0,
  };
}

/**
 * Zooms to `scale` while keeping the point under `at` where it is.
 *
 * That is what makes a pinch feel attached to the fingers: the spot between
 * them stays between them. A button press pivots on the centre (`at` = 0, 0).
 */
export function zoomAt(
  view: ZoomView,
  scale: number,
  at: { x: number; y: number },
  content: Box,
  viewport: Box,
): ZoomView {
  const next = clampScale(scale);
  const factor = next / view.scale;
  return clampPan(
    {
      scale: next,
      x: at.x - (at.x - view.x) * factor,
      y: at.y - (at.y - view.y) * factor,
    },
    content,
    viewport,
  );
}
