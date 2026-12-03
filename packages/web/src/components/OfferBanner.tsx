import { OFFER_DISCOUNT_PERCENT, type WeeklyOffers } from "@sticker-collector/shared";
import { offerLastDayLabel } from "../lib/offers";

export interface OfferBannerProps {
  offers: WeeklyOffers | undefined;
}

/**
 * One line above the shelf: how many things are half price, and until when.
 *
 * The badges say *which*; this says *that*, and *how long* — eight badges
 * scattered across three pages are easy to miss, and a deal with no end date
 * reads as the new price. Absent when nothing is on offer.
 */
export function OfferBanner({ offers }: OfferBannerProps) {
  const count = offers?.items.length ?? 0;
  if (!offers || count === 0) return null;

  return (
    <p
      role="status"
      className="mb-4 rounded-xl border border-magenta/40 bg-magenta/10 px-4 py-2 font-body text-sm text-ink"
    >
      <span className="font-bold text-magenta">
        {count} {count === 1 ? "unlock" : "unlocks"} {OFFER_DISCOUNT_PERCENT}% off
      </span>{" "}
      this week · through {offerLastDayLabel(offers.endsOn)}
    </p>
  );
}
