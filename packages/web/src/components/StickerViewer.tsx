import gsap from "gsap";
import {
  type ReactNode,
  type PointerEvent as ReactPointerEvent,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { imageSrc } from "../lib/imageUpload";
import { prefersMotion } from "../lib/placement";
import { saveSticker } from "../lib/saveImage";
import { cardFade, cardTilt, SWIPE_CLAIM_PX, SWIPE_COMMIT_PX, swipeDirection } from "../lib/swipe";
import { CAPTION_PEEK_PAD, CaptionDrawer } from "./CaptionDrawer";
import { ImageZoom } from "./ImageZoom";
import { Button, ImageTile, Sheet } from "./ui";
import { cx } from "./ui/cx";

/**
 * One thing the viewer can show: an owned sticker, or a finished puzzle.
 *
 * An `OwnedSticker` is one as it stands — the extra fields are for a puzzle,
 * which keeps the shape it was imported at (P9-07) and has a word to show
 * beneath its title.
 */
export interface ViewerItem {
  id: string;
  imageKey: string;
  title: string | null;
  description: string | null;
  /** Named in the header when there is no title: "rare sticker". */
  tier?: string;
  /** Rendered under the description, inside the same scrolling caption. */
  caption?: ReactNode;
}

export interface StickerViewerProps {
  /**
   * The stickers this viewer can move through — **collected ones only**.
   *
   * A locked sticker has nothing to show: its art is the thing being earned,
   * and in an album that hides locked slots it is not even downloaded. Passing
   * only what is owned is what makes "swipe to the next one" mean the next one
   * you actually have, rather than skipping past holes.
   */
  stickers: ViewerItem[];
  /** Index into `stickers`, or null when the viewer is closed. */
  index: number | null;
  onIndex: (index: number) => void;
  onClose: () => void;
  /** The save-to-device button. A sticker is a thing you keep; a puzzle
   *  carousel is somewhere you read. On by default. */
  downloadable?: boolean;
}

/**
 * One sticker, full size, with whatever the author wrote about it.
 *
 * Swiping moves between stickers **without closing** — the point is to look
 * through a collection, and a viewer that shut on every step would make that
 * eleven taps instead of one gesture. Arrow keys do the same thing, because a
 * swipe cannot be performed with a keyboard and this is the only way to read a
 * sticker's description.
 */
/** How far a thrown card tilts as it leaves. Bigger than the drag tilt: the
 *  exit is the flourish, the drag is the feedback. */
const CARD_FLY_DEG = 18;

/** Which way a gesture went, decided once and then held: sideways turns the
 *  page, up and down works the drawer. Null until it has gone far enough. */
type Axis = "x" | "y" | null;

function lockAxis(dx: number, dy: number): Axis {
  if (Math.max(Math.abs(dx), Math.abs(dy)) <= SWIPE_CLAIM_PX) return null;
  return Math.abs(dx) > Math.abs(dy) ? "x" : "y";
}

export function StickerViewer({
  stickers,
  index,
  onIndex,
  onClose,
  downloadable = true,
}: StickerViewerProps) {
  const drag = useRef<{ x: number; y: number; id: number; axis: Axis } | null>(null);
  /** Set once a finger has travelled; swallows the click that ends a swipe. */
  const dragged = useRef(false);
  const frame = useRef<HTMLDivElement>(null);
  const [zoomed, setZoomed] = useState(false);
  const [reading, setReading] = useState(false);
  // Which way the last step went, so the new sticker enters from the side the
  // old one left towards. Without it every change slides in from the same
  // edge, and "back" feels identical to "next".
  const direction = useRef(1);
  const previous = useRef(index);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const open = index !== null && stickers.length > 0;
  const current = open ? stickers[Math.min(index, stickers.length - 1)] : undefined;

  const step = (by: number) => {
    if (index === null) return;
    // Clamped, not wrapped: running off the end of a collection should stop,
    // not silently start it again.
    const next = Math.min(Math.max(index + by, 0), stickers.length - 1);
    if (next !== index) {
      direction.current = by > 0 ? 1 : -1;
      onIndex(next);
    }
  };

  // Closing the viewer forgets the zoom; the drawer stays as it was between
  // pictures (someone reading words wants the next words, too) but not between
  // visits.
  useEffect(() => {
    if (!open) {
      setZoomed(false);
      setReading(false);
    }
  }, [open]);

  useEffect(() => {
    if (!open || zoomed) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "ArrowRight") step(1);
      if (event.key === "ArrowLeft") step(-1);
      if (event.key === "ArrowUp") setReading(true);
      if (event.key === "ArrowDown") setReading(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  /** Is there a sticker that way? */
  const canStep = (by: number) =>
    index !== null && index + by >= 0 && index + by <= stickers.length - 1;

  /** Puts a released card back where it started. */
  const settle = () => {
    if (!frame.current) return;
    if (!prefersMotion()) {
      gsap.set(frame.current, { x: 0, rotation: 0, opacity: 1 });
      return;
    }
    gsap.to(frame.current, {
      x: 0,
      rotation: 0,
      opacity: 1,
      duration: 0.35,
      ease: "elastic.out(1, 0.6)",
    });
  };

  /** Throws the card off the screen, then steps. The next one enters from the
   *  opposite edge, which is what makes the pair read as one movement. */
  const release = (by: 1 | -1) => {
    if (!frame.current || !prefersMotion()) {
      step(by);
      return;
    }
    gsap.to(frame.current, {
      x: by > 0 ? -window.innerWidth : window.innerWidth,
      rotation: by > 0 ? -CARD_FLY_DEG : CARD_FLY_DEG,
      opacity: 0,
      duration: 0.22,
      ease: "power2.in",
      onComplete: () => step(by),
    });
  };

  // The slide. It runs on a CHANGE of index, never on open — a sheet that is
  // still animating in should not also have its contents flying across it.
  useLayoutEffect(() => {
    const from = previous.current;
    previous.current = index;
    if (index === null || from === null || from === index) return;
    if (!frame.current || !prefersMotion()) return;

    gsap.fromTo(
      frame.current,
      {
        // `x: 0` is not decoration. The card that just left is the same node,
        // and the throw parked it at x = ±innerWidth. Setting only `xPercent`
        // here leaves that translation in place, so the entry starts on the
        // side the card flew OFF towards and slides back — which reads as the
        // next sticker arriving from the wrong edge. It only ever showed up
        // after a swipe; the arrow keys never set `x`, so they looked right.
        x: 0,
        xPercent: direction.current * 60,
        rotation: direction.current * CARD_FLY_DEG,
        autoAlpha: 0,
      },
      {
        xPercent: 0,
        x: 0,
        rotation: 0,
        autoAlpha: 1,
        opacity: 1,
        duration: 0.28,
        ease: "power2.out",
        clearProps: "transform",
      },
    );
  }, [index]);

  const save = async () => {
    if (!current || saving) return;
    setSaving(true);
    setFailed(null);
    try {
      await saveSticker(current.imageKey, current.title);
    } catch {
      setFailed("The image could not be saved.");
    } finally {
      setSaving(false);
    }
  };

  if (!current || index === null) return null;

  const title = current.title ?? (current.tier ? `${current.tier} sticker` : "Untitled");
  const hasCaption = Boolean(current.title || current.description || current.caption);

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={title}
      leading={
        downloadable && (
          <Button
            variant="ghost"
            tone="neutral"
            size="sm"
            disabled={saving}
            // Icon only, so the name has to come from here — otherwise the
            // button is announced as "button" and a keyboard or screen-reader
            // user has no idea what it does.
            aria-label="Save image to this device"
            onClick={() => void save()}
          >
            <DownloadIcon />
          </Button>
        )
      }
      trailing={
        <Button variant="ghost" tone="neutral" size="sm" onClick={onClose}>
          Close
        </Button>
      }
    >
      <div className="flex min-h-0 flex-1 flex-col gap-3">
        <div
          ref={frame}
          // The SLIDE moves, not just the picture: the image and the words
          // about it are one page, and a page turns as a whole.
          //
          // `touch-action: none` here is still the fix for the old bug — a
          // gesture that let the browser own the frames scrolled the album
          // underneath while the picture sat still. The open drawer's text
          // hands vertical panning back to the browser so it can scroll.
          style={{ touchAction: "none" }}
          className="relative min-h-0 flex-1 overflow-hidden select-none"
          // A drag ends in a click on whatever was under the finger — the
          // picture or the grabber. It was a swipe, so the click is swallowed.
          onClickCapture={(event) => {
            if (!dragged.current) return;
            dragged.current = false;
            event.stopPropagation();
            event.preventDefault();
          }}
          onPointerDown={(event: ReactPointerEvent<HTMLDivElement>) => {
            dragged.current = false;
            if (event.pointerType === "mouse") return;
            drag.current = { x: event.clientX, y: event.clientY, id: event.pointerId, axis: null };
          }}
          onPointerMove={(event: ReactPointerEvent<HTMLDivElement>) => {
            const from = drag.current;
            if (!from || !frame.current) return;

            const dx = event.clientX - from.x;
            const dy = event.clientY - from.y;
            if (!from.axis) {
              from.axis = lockAxis(dx, dy);
              if (!from.axis) return;
              dragged.current = true;
              // Captured once the gesture is claimed, not on touch-down, so a
              // plain tap still lands on the picture as a click. After this a
              // finger that leaves the slide mid-flick still reports here.
              event.currentTarget.setPointerCapture?.(event.pointerId);
            }
            // Up and down belong to the drawer, and it only answers on release.
            if (from.axis === "y") return;

            // At the ends of the collection the slide still moves, but only a
            // quarter as far: the resistance IS the message that there is
            // nothing that way.
            const room = (dx < 0 && index === stickers.length - 1) || (dx > 0 && index === 0);
            const travelled = room ? dx * 0.25 : dx;

            gsap.set(frame.current, {
              x: travelled,
              rotation: cardTilt(travelled),
              opacity: cardFade(travelled),
            });
          }}
          onPointerUp={(event: ReactPointerEvent<HTMLDivElement>) => {
            const from = drag.current;
            drag.current = null;
            if (!from || !frame.current) return;

            const dx = event.clientX - from.x;
            const dy = event.clientY - from.y;

            if (from.axis === "y") {
              // Swipe up opens the words, swipe down puts them away.
              const vertical = swipeDirection(dy, dx);
              if (vertical !== 0 && hasCaption) setReading(vertical < 0);
              return;
            }

            const committed =
              Math.abs(dx) > SWIPE_COMMIT_PX &&
              Math.abs(dx) > Math.abs(dy) &&
              canStep(dx < 0 ? 1 : -1);

            if (committed) {
              // Right means "back", the way pages turn.
              release(dx < 0 ? 1 : -1);
              return;
            }

            // Snapped back, not cut back: a slide that teleports home reads as
            // the app having missed the gesture.
            settle();
          }}
          onPointerCancel={() => {
            drag.current = null;
            settle();
          }}
        >
          <button
            type="button"
            aria-label={`View ${title} full size`}
            onClick={() => setZoomed(true)}
            className={cx(
              "absolute inset-x-0 top-0 flex cursor-zoom-in items-center justify-center",
              "outline-none focus-visible:outline-2 focus-visible:outline-cyan",
              // A closed drawer peeks over the bottom; the picture stops above
              // it so the whole of it is always visible.
              hasCaption ? cx("bottom-0", CAPTION_PEEK_PAD) : "bottom-0",
            )}
          >
            <ImageTile
              // Keyed so moving to the next sticker shimmers again rather than
              // showing the previous picture until the new one decodes.
              key={current.id}
              src={imageSrc(current.imageKey)}
              // Contained, never cropped: a landscape puzzle and a portrait
              // sticker are both shown whole and centred.
              className="object-contain"
              loading="eager"
            />
          </button>

          {/* Title and description in ONE scrolling block, not two. A long
              description with its own scrollbar beneath a fixed title reads as
              two panels; this reads as a caption that happens to be long. */}
          {hasCaption && (
            <CaptionDrawer expanded={reading} onExpanded={setReading}>
              {current.title && (
                <h3 className="font-display text-xl tracking-display text-ink uppercase italic">
                  {current.title}
                </h3>
              )}
              {current.description && (
                <p className="mt-2 whitespace-pre-line font-body text-md text-ink-secondary leading-relaxed">
                  {current.description}
                </p>
              )}
              {current.caption}
            </CaptionDrawer>
          )}
        </div>

        {failed && (
          <p role="alert" className="text-center font-body text-sm text-magenta">
            {failed}
          </p>
        )}

        <p aria-live="polite" className="text-center font-numeric text-sm text-ink-muted">
          {index + 1} of {stickers.length}
        </p>
      </div>

      {zoomed && (
        <ImageZoom
          key={current.id}
          imageKey={current.imageKey}
          alt={title}
          onClose={() => setZoomed(false)}
        />
      )}
    </Sheet>
  );
}

/** Arrow into a tray — the download glyph, drawn rather than imported so the
 *  app keeps its single-file-per-icon-free rule and ships no icon font. */
function DownloadIcon() {
  return (
    <svg
      // Explicitly "true": the lint rule that demands a <title> accepts the
      // string form only, and a decorative glyph next to a labelled button
      // should stay out of the accessibility tree.
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="size-5"
    >
      <path d="M12 3v12" />
      <path d="m7 11 5 5 5-5" />
      <path d="M4 20h16" />
    </svg>
  );
}
