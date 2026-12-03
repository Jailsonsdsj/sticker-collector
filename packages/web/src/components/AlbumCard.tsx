import type { AlbumSummary } from "@sticker-collector/shared";
import { Link } from "react-router";
import { imageSrc } from "../lib/imageUpload";
import { OfferBadge, UnlockPrice } from "./OfferTag";
import { Badge, Button, ImageTile, OptionsMenu, ProgressBar } from "./ui";
import { cx } from "./ui/cx";

export interface AlbumCardProps {
  album: AlbumSummary;
  onUnlock: () => void;
  /**
   * Opens the delete confirmation. Absent leaves the card with no ⋯ at all,
   * rather than an options button whose only option is missing.
   */
  onDelete?: () => void;
  /** This week's half price, or null/absent when it is not on offer. */
  offerPrice?: number | null;
  /**
   * Overrides the server's affordability cue. The server judged it against the
   * full price; an album on offer can be affordable at half when it is not at
   * full, and the shelf is the one that knows the offer.
   */
  affordable?: boolean;
}

/**
 * One album on the shelf.
 *
 * The cover is **one image**. Locked and unlocked render the identical `src`
 * and differ only by `--filter-locked` — there is never a second, grayscale
 * asset to store, upload or keep in step, and the reveal is a transition on
 * that filter rather than a swap.
 *
 * Beneath the cover sits a single full-width control spanning the card
 * (`prd/04-albums.md` §6): **Unlock ‹price›** while locked, the progress bar
 * once it is open.
 */
export function AlbumCard({
  album,
  onUnlock,
  onDelete,
  offerPrice = null,
  affordable: affordableOverride,
}: AlbumCardProps) {
  const locked = album.status === "locked";
  const affordable = affordableOverride ?? album.affordable;
  const onOffer = locked && offerPrice !== null;

  return (
    // `relative` so the ⋯ can be positioned over the cover. It has to be a
    // SIBLING of the link and not a child: a button inside an anchor is invalid
    // markup, and the press would open the album on its way to the menu.
    <div className="relative flex flex-col gap-2">
      <Link
        data-album-id={album.id}
        to={`/albums/${album.id}`}
        aria-label={`${album.title}, ${album.percent}% complete`}
        className="relative block overflow-hidden rounded-2xl border border-border focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan"
        style={{ aspectRatio: "var(--aspect-card)" }}
      >
        {/* Sits behind the cover and does nothing until an unlock plays it. */}
        <span
          data-part="unlock-ring"
          aria-hidden
          className="pointer-events-none absolute inset-0 m-auto size-32 rounded-full border-2 border-coin opacity-0"
        />
        <ImageTile
          src={imageSrc(album.coverKey)}
          className="object-cover transition-[filter] duration-500"
          style={{ filter: locked ? "var(--filter-locked)" : "var(--filter-unlocked)" }}
        />

        {/* Says what it is, because the shelf holds two kinds of thing and a
            puzzle has said so since it arrived. A card that names one kind and
            not the other reads as the unnamed one being the default, which is
            not how the shelf works.

            `overlay` is a scrim and **ignores the tone by design** — it has to
            read on any artwork — so the word is what tells the two apart, not
            the colour. The tone is set to the card's own accent to match how
            the puzzle card declares its badge, and for the day the variant
            starts honouring it. */}
        <span className="absolute top-2 left-2 flex flex-col items-start gap-1">
          <Badge tone="cyan" variant="overlay" size="sm">
            Album
          </Badge>
          {/* Under the kind, not in a corner of its own: the right-hand
              corner belongs to the ⋯ and the status badges. */}
          {onOffer && <OfferBadge />}
        </span>

        {/* Moved to the right to make room, which is where a puzzle's status
            badge already sits. */}
        {/* The last slot is the hardest and the most motivating, so the app
            points at it rather than leaving the user to count. */}
        {/* Shifted clear of the ⋯ when there is one: 44px of trigger plus a
            gap. Two things cannot share the same corner, and the status is the
            one that can move — the control has to stay under the thumb that
            reaches for it. */}
        {album.almostThere && (
          <span className={cx("absolute top-2", onDelete ? "right-12" : "right-2")}>
            <Badge tone="coin" variant="overlay" size="sm">
              {album.remaining === 1 ? "1 to go" : `${album.remaining} to go`}
            </Badge>
          </span>
        )}

        {album.status === "completed" && (
          <span className={cx("absolute top-2", onDelete ? "right-12" : "right-2")}>
            <Badge tone="lime" variant="overlay" size="sm">
              Complete
            </Badge>
          </span>
        )}
      </Link>

      {onDelete && (
        <OptionsMenu
          className="absolute top-0 right-0"
          label={album.title}
          items={[{ label: "Delete album", onSelect: onDelete, tone: "danger" }]}
        />
      )}

      {/* Wraps rather than truncates — see `PuzzleCard`. Changed here too so
          the two cards in one grid keep the same title treatment; a puzzle
          showing its whole name beside an album hiding half of its would be a
          new inconsistency in place of the one being fixed. */}
      <h3 className="min-h-[2lh] text-center font-body text-xs font-bold break-words text-ink">
        {album.title}
      </h3>

      {locked ? (
        <Button
          block
          size="sm"
          tone={affordable ? "coin" : "neutral"}
          variant={affordable ? "solid" : "outline"}
          onClick={onUnlock}
          // The affordability cue: an album the balance could open right now is
          // marked, so "what can I afford" needs no arithmetic (§Enhancements).
          className={cx(affordable && "shadow-coin")}
        >
          <UnlockPrice price={album.unlockPrice} offerPrice={onOffer ? offerPrice : null} />
        </Button>
      ) : (
        <ProgressBar
          value={album.percent}
          size="md"
          tone={album.status === "completed" ? "lime" : "cyan"}
          label={`${album.percent}%`}
          aria-label={`${album.title}: ${album.owned} of ${album.total} collected`}
        />
      )}
    </div>
  );
}
