import {
  type PointerEvent as ReactPointerEvent,
  type WheelEvent as ReactWheelEvent,
  useRef,
  useState,
} from "react";
import { type Box, clampPan, FIT, ZOOM_DOUBLE_TAP, type ZoomView, zoomAt } from "./zoom";

/** Two taps closer together than this are a double tap. */
const DOUBLE_TAP_MS = 300;
/** Travel under this is a tap, not a drag. */
const TAP_SLOP_PX = 8;

type Point = { x: number; y: number };

/**
 * Pinch, drag, wheel and double tap for the full-size image view.
 *
 * Every pointer on the stage is tracked by id: one finger pans (when zoomed),
 * two pinch about their midpoint. The view is clamped on every frame, so a
 * picture can never be dragged off into the dark.
 */
export function useZoomGesture(content: Box) {
  const [view, setView] = useState<ZoomView>(FIT);
  const stage = useRef<HTMLDivElement>(null);
  const pointers = useRef(new Map<number, Point>());
  const tap = useRef<{ at: number; start: Point } | null>(null);
  const lastTap = useRef(0);

  const viewport = (): Box => ({
    width: stage.current?.clientWidth ?? window.innerWidth,
    height: stage.current?.clientHeight ?? window.innerHeight,
  });

  /** A client point, relative to the centre of the stage. */
  const local = (x: number, y: number): Point => {
    const rect = stage.current?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };
    return { x: x - rect.left - rect.width / 2, y: y - rect.top - rect.height / 2 };
  };

  const zoomTo = (scale: number, at: Point = { x: 0, y: 0 }) =>
    setView((v) => zoomAt(v, scale, at, content, viewport()));

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    event.currentTarget.setPointerCapture?.(event.pointerId);
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    tap.current =
      pointers.current.size === 1
        ? { at: Date.now(), start: { x: event.clientX, y: event.clientY } }
        : null;
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const before = pointers.current.get(event.pointerId);
    if (!before) return;
    const others = [...pointers.current.entries()].filter(([id]) => id !== event.pointerId);
    const now = { x: event.clientX, y: event.clientY };
    pointers.current.set(event.pointerId, now);

    const other = others[0]?.[1];
    if (other) {
      // Pinch: scale by the change in spread, pivot on the midpoint, and follow
      // the midpoint as it moves — two fingers can zoom and pan at once.
      const spread = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y) || 1;
      const ratio = spread(now, other) / spread(before, other);
      const mid = local((now.x + other.x) / 2, (now.y + other.y) / 2);
      const shift = { x: (now.x - before.x) / 2, y: (now.y - before.y) / 2 };
      setView((v) => {
        const zoomed = zoomAt(v, v.scale * ratio, mid, content, viewport());
        return clampPan(
          { ...zoomed, x: zoomed.x + shift.x, y: zoomed.y + shift.y },
          content,
          viewport(),
        );
      });
      return;
    }
    const dx = now.x - before.x;
    const dy = now.y - before.y;
    setView((v) => clampPan({ ...v, x: v.x + dx, y: v.y + dy }, content, viewport()));
  };

  const onPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    pointers.current.delete(event.pointerId);
    const started = tap.current;
    tap.current = null;
    if (!started || pointers.current.size > 0) return;
    const travel = Math.hypot(event.clientX - started.start.x, event.clientY - started.start.y);
    if (travel > TAP_SLOP_PX) return;

    const now = Date.now();
    if (now - lastTap.current < DOUBLE_TAP_MS) {
      lastTap.current = 0;
      // Double tap toggles: zoomed in on the spot, or back to fitted.
      setView((v) =>
        v.scale > 1
          ? FIT
          : zoomAt(v, ZOOM_DOUBLE_TAP, local(event.clientX, event.clientY), content, viewport()),
      );
      return;
    }
    lastTap.current = now;
  };

  const onPointerCancel = (event: ReactPointerEvent<HTMLDivElement>) => {
    pointers.current.delete(event.pointerId);
    tap.current = null;
  };

  const onWheel = (event: ReactWheelEvent<HTMLDivElement>) => {
    const factor = Math.exp(-event.deltaY * 0.002);
    const at = local(event.clientX, event.clientY);
    setView((v) => zoomAt(v, v.scale * factor, at, content, viewport()));
  };

  return {
    view,
    stage,
    zoomTo,
    fit: () => setView(FIT),
    handlers: { onPointerDown, onPointerMove, onPointerUp, onPointerCancel, onWheel },
  };
}
