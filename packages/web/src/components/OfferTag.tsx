import { OFFER_DISCOUNT_PERCENT } from "@sticker-collector/shared";
import { Badge } from "./ui";

/**
 * The corner badge on a card that is in this week's offer.
 *
 * Solid, not `overlay`: the overlay scrim ignores its tone on purpose, and a
 * sale that looks like every other label on the shelf is a sale nobody sees.
 */
export function OfferBadge() {
  return (
    <Badge tone="magenta" variant="solid" size="sm">
      {OFFER_DISCOUNT_PERCENT}% off
    </Badge>
  );
}

export interface UnlockPriceProps {
  /** The sealed unlock price. */
  price: number;
  /** This week's price, or null when the item is not on offer. */
  offerPrice: number | null;
}

/**
 * "Unlock 300", or "Unlock ~~300~~ 150" while on offer.
 *
 * The full price stays visible and struck through rather than replaced: the
 * discount is only legible next to what it is a discount *from*. Screen
 * readers get a sentence, because a struck-through number read aloud is just
 * a second number.
 */
export function UnlockPrice({ price, offerPrice }: UnlockPriceProps) {
  if (offerPrice === null) return <>Unlock {price}</>;
  return (
    <>
      <span className="sr-only">
        Unlock for {offerPrice}, was {price}
      </span>
      <span aria-hidden className="inline-flex items-baseline gap-1">
        Unlock <s className="font-numeric opacity-60">{price}</s>
        <span className="font-numeric">{offerPrice}</span>
      </span>
    </>
  );
}
