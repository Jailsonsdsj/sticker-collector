import { type PointerEvent, useEffect, useRef, useState } from "react";
import {
  clampDrag,
  type FabBounds,
  isTap,
  loadFabPosition,
  measureBounds,
  saveFabPosition,
  snapToEdge,
  toPixels,
} from "./fabPosition";

/**
 * The floating button's position and the drag that moves it.
 *
 * The arithmetic is `fabPosition.ts`; this is the wiring. A press that never
 * travels past the tap slop stays a tap — `consumeDrag()` tells the click
 * handler whether the click it is about to handle was really the end of a drag.
 *
 * `remeasure` is anything that can move the floor: the route (a screen may
 * bring its own fixed bar) and whether the button is shown at all.
 */
export function useFabDrag(size: number, margin: number, remeasure: unknown[]) {
  const [position, setPosition] = useState(loadFabPosition);
  const [bounds, setBounds] = useState<FabBounds | null>(null);
  const [dragAt, setDragAt] = useState<{ x: number; y: number } | null>(null);
  const press = useRef<{ x: number; y: number; fromX: number; fromY: number } | null>(null);
  const dragged = useRef(false);

  useEffect(() => {
    const measure = () => setBounds(measureBounds(size, margin));
    const frame = requestAnimationFrame(measure);
    window.addEventListener("resize", measure);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", measure);
    };
  }, [size, margin, ...remeasure]);

  const at = bounds ? (dragAt ?? toPixels(position, bounds)) : null;

  const handlers = {
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      if (!at) return;
      press.current = { x: event.clientX, y: event.clientY, fromX: at.x, fromY: at.y };
      dragged.current = false;
      event.currentTarget.setPointerCapture?.(event.pointerId);
    },
    onPointerMove: (event: PointerEvent<HTMLElement>) => {
      const from = press.current;
      if (!from || !bounds) return;
      const dx = event.clientX - from.x;
      const dy = event.clientY - from.y;
      if (!dragged.current && isTap(dx, dy)) return;
      dragged.current = true;
      setDragAt(clampDrag(from.fromX + dx, from.fromY + dy, bounds));
    },
    onPointerUp: () => {
      press.current = null;
      if (!dragged.current || !dragAt || !bounds) return;
      const next = snapToEdge(dragAt.x, dragAt.y, bounds);
      setPosition(next);
      saveFabPosition(next);
      setDragAt(null);
    },
  };

  /** True once, after a drag: the click that ends a drag is not a tap. */
  const consumeDrag = () => {
    const was = dragged.current;
    dragged.current = false;
    return was;
  };

  return { at, dragging: dragAt !== null, handlers, consumeDrag };
}
