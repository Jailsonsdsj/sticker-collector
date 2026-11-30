import type { Puzzle } from "@sticker-collector/shared";
import { useMemo, useState } from "react";
import { useLocation } from "react-router";
import { carouselPuzzles, loadCarouselOrder, orderForCarousel } from "../lib/carouselOrder";
import { usePuzzles } from "../lib/queries";
import { useFabDrag } from "../lib/useFabDrag";
import { StickerViewer, type ViewerItem } from "./StickerViewer";
import { cx } from "./ui/cx";
import { VocabularyCard } from "./VocabularyCard";

/** 56px: past the 44px touch minimum with room for a glyph that reads. */
const SIZE = 56;
const MARGIN = 16;

/**
 * The floating button that opens every finished puzzle, with its word.
 *
 * On every screen, because the point is to glance at a word you learned
 * without leaving what you were doing. **Absent until a puzzle is finished**:
 * a button on every screen that opens onto nothing is clutter with a shadow.
 *
 * It can be dragged anywhere; let go, it slides to the nearer side at the
 * height it was dropped, and remembers that on this device. The floor is
 * whatever fixed bar is highest — the tab bar, or a puzzle's buy bar — so it
 * never sits on a control.
 *
 * The carousel is the sticker viewer, not a second one: swiping, the arrow keys
 * and the counter are the same gestures in both places. The order is chosen in
 * Settings and drawn on **open**, so a random order is new each time and holds
 * still while you swipe back through it.
 */
export function VocabularyFab() {
  const { data } = usePuzzles();
  const done = useMemo(() => carouselPuzzles(data ?? []), [data]);
  const location = useLocation();

  const [shown, setShown] = useState<Puzzle[]>([]);
  const [index, setIndex] = useState<number | null>(null);
  const { at, dragging, handlers, consumeDrag } = useFabDrag(SIZE, MARGIN, [
    location.pathname,
    done.length,
  ]);

  if (done.length === 0 || !at) return null;

  const openCarousel = () => {
    setShown(orderForCarousel(done, loadCarouselOrder()));
    setIndex(0);
  };

  const items: ViewerItem[] = shown.map((p) => ({
    id: p.id,
    imageKey: p.imageKey,
    title: p.title,
    description: p.description,
    aspectRatio: `${p.imageWidth} / ${p.imageHeight}`,
    caption: <VocabularyCard vocabulary={p.vocabulary} bare />,
  }));

  return (
    <>
      <button
        type="button"
        aria-label={`Finished puzzles and their words (${done.length})`}
        style={{ left: at.x, top: at.y, width: SIZE, height: SIZE, touchAction: "none" }}
        className={cx(
          "fixed z-30 flex cursor-grab items-center justify-center rounded-full select-none",
          "border border-cyan bg-panel text-cyan shadow-lg",
          "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan",
          // Glides to the side on release; follows the finger exactly while held.
          dragging
            ? "cursor-grabbing"
            : "transition-[left,top] duration-200 motion-reduce:transition-none",
        )}
        {...handlers}
        onPointerCancel={handlers.onPointerUp}
        onClick={() => {
          // A drag ends with a click on the same element; it was a move, not a tap.
          if (!consumeDrag()) openCarousel();
        }}
      >
        <BookIcon />
      </button>

      <StickerViewer
        stickers={items}
        index={index}
        onIndex={setIndex}
        onClose={() => setIndex(null)}
        downloadable={false}
      />
    </>
  );
}

/** An open book — drawn, not imported, as the app's other glyphs are. */
function BookIcon() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="size-6"
    >
      <path d="M2 5c3-1.5 6.5-1.5 10 1 3.5-2.5 7-2.5 10-1v14c-3-1.5-6.5-1.5-10 1-3.5-2.5-7-2.5-10-1z" />
      <path d="M12 6v14" />
    </svg>
  );
}
