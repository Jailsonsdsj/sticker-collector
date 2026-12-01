import { useEffect, useState } from "react";
import { imageSrc } from "../lib/imageUpload";
import { useZoomGesture } from "../lib/useZoomGesture";
import { type Box, ZOOM_MAX, ZOOM_MIN, ZOOM_STEP } from "../lib/zoom";
import { Button } from "./ui";
import { cx } from "./ui/cx";

export interface ImageZoomProps {
  imageKey: string;
  /** Read aloud in place of the picture. */
  alt: string;
  onClose: () => void;
}

/**
 * One picture, as large as the screen allows, that can be zoomed into.
 *
 * Pinch, double tap, the wheel, or the buttons — the buttons are not a
 * fallback for desktop only: a pinch is not something every hand can do, and
 * "Fit" is the way back from having zoomed somewhere you did not mean to.
 *
 * Rendered inside the viewer's sheet, so it lives in the same top layer and
 * needs no portal. Escape closes this view first, not the whole sheet.
 */
export function ImageZoom({ imageKey, alt, onClose }: ImageZoomProps) {
  const [content, setContent] = useState<Box>({ width: 0, height: 0 });
  const { view, stage, zoomTo, fit, handlers } = useZoomGesture(content);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        // Captured and stopped, or the native <dialog> takes Escape as "close
        // the sheet" and the viewer disappears along with the zoom.
        event.preventDefault();
        event.stopImmediatePropagation();
        onClose();
      }
      if (event.key === "+" || event.key === "=") zoomTo(view.scale * ZOOM_STEP);
      if (event.key === "-") zoomTo(view.scale / ZOOM_STEP);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  });

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Full size image"
      className="fixed inset-0 z-20 flex flex-col bg-void"
    >
      <div
        ref={stage}
        data-testid="zoom-stage"
        style={{ touchAction: "none" }}
        className="relative min-h-0 flex-1 cursor-grab overflow-hidden select-none"
        {...handlers}
      >
        <img
          src={imageSrc(imageKey)}
          alt={alt}
          draggable={false}
          onContextMenu={(event) => event.preventDefault()}
          onLoad={(event) =>
            setContent({
              width: event.currentTarget.naturalWidth,
              height: event.currentTarget.naturalHeight,
            })
          }
          style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})` }}
          className="h-full w-full object-contain [-webkit-touch-callout:none]"
        />
      </div>

      <div
        className={cx(
          "absolute inset-x-0 top-0 flex justify-end px-4",
          "pt-[calc(env(safe-area-inset-top)+var(--space-4))]",
        )}
      >
        <Button variant="outline" tone="neutral" size="sm" onClick={onClose}>
          Close
        </Button>
      </div>

      <div
        className={cx(
          "flex shrink-0 items-center justify-center gap-3 border-border border-t bg-panel px-4 pt-3",
          "pb-[calc(env(safe-area-inset-bottom)+var(--space-3))]",
        )}
      >
        <Button
          variant="outline"
          tone="neutral"
          size="sm"
          aria-label="Zoom out"
          disabled={view.scale <= ZOOM_MIN}
          onClick={() => zoomTo(view.scale / ZOOM_STEP)}
        >
          −
        </Button>
        <Button
          variant="outline"
          tone="cyan"
          size="sm"
          disabled={view.scale === ZOOM_MIN && view.x === 0 && view.y === 0}
          onClick={fit}
        >
          Fit
        </Button>
        <Button
          variant="outline"
          tone="neutral"
          size="sm"
          aria-label="Zoom in"
          disabled={view.scale >= ZOOM_MAX}
          onClick={() => zoomTo(view.scale * ZOOM_STEP)}
        >
          +
        </Button>
        <span aria-live="polite" className="w-12 text-right font-numeric text-sm text-ink-muted">
          {Math.round(view.scale * 100)}%
        </span>
      </div>
    </div>
  );
}
