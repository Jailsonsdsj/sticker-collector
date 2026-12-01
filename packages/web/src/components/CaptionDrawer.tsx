import type { ReactNode } from "react";
import { cx } from "./ui/cx";

/** The collapsed drawer's height, in the spacing scale. The viewer reserves
 *  the same room under the picture, so a closed drawer never covers it. */
export const CAPTION_PEEK = "max-h-24";
export const CAPTION_PEEK_PAD = "pb-24";

export interface CaptionDrawerProps {
  expanded: boolean;
  onExpanded: (expanded: boolean) => void;
  children: ReactNode;
}

/**
 * The words about a picture, in a drawer that slides up over it.
 *
 * Closed, it peeks: the grabber and the first lines, so there is visibly more
 * to read. Open, it covers most of the picture on a translucent panel — the
 * picture stays faintly behind, which is what says "this is about that".
 *
 * The swipe itself is the viewer's, not the drawer's: one element owns the
 * finger, decides whether it went sideways (next picture) or up and down (this
 * drawer), and tells the drawer. Two owners would fight over pointer capture.
 * The grabber is a real button, so the drawer opens without a swipe too.
 */
export function CaptionDrawer({ expanded, onExpanded, children }: CaptionDrawerProps) {
  return (
    <section
      aria-label="Description"
      data-caption
      className={cx(
        "absolute inset-x-0 bottom-0 flex flex-col overflow-hidden rounded-t-3xl",
        "border border-border border-b-0 bg-panel/85 shadow-lg backdrop-blur-md",
        "transition-[max-height] duration-300 ease-out motion-reduce:transition-none",
        expanded ? "max-h-[75%]" : CAPTION_PEEK,
      )}
    >
      <button
        type="button"
        aria-expanded={expanded}
        aria-label={expanded ? "Hide description" : "Show description"}
        onClick={() => onExpanded(!expanded)}
        className={cx(
          "flex w-full shrink-0 cursor-pointer justify-center pt-2 pb-3 outline-none",
          "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-cyan",
        )}
      >
        {/* The home-indicator bar: the shape everyone already reads as "pull". */}
        <span aria-hidden className="block h-1 w-10 rounded-full bg-ink-dim" />
      </button>

      <div
        // Open, the text scrolls vertically and the browser owns that; sideways
        // still reaches the viewer, so a swipe on the words turns the page too.
        // Closed, nothing scrolls and every gesture is the viewer's.
        style={{ touchAction: expanded ? "pan-y" : "none" }}
        className={cx("min-h-0 px-5 pb-5", expanded ? "overflow-y-auto" : "overflow-hidden")}
      >
        {children}
      </div>
    </section>
  );
}
