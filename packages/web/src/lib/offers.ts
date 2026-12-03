import { addDays, type OfferKind, type WeeklyOffers } from "@sticker-collector/shared";

/** The offer price of one item, or null when it is not on offer. */
export type OfferLookup = (kind: OfferKind, id: string) => number | null;

/**
 * Turns this week's offer into a lookup the shelf can ask per card.
 *
 * Absent (still loading, or failed) is "nothing on offer": every card shows
 * its full price, which is what the server would charge for anything it has
 * not dealt — so a slow offer request can never show a price that is wrong.
 */
export function offerLookup(offers: WeeklyOffers | undefined): OfferLookup {
  const prices = new Map(
    (offers?.items ?? []).map((item) => [`${item.kind}:${item.id}`, item.offerPrice]),
  );
  return (kind, id) => prices.get(`${kind}:${id}`) ?? null;
}

const DAY = new Intl.DateTimeFormat(undefined, {
  weekday: "short",
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});

/**
 * "Sun, 6 Dec" — the LAST day the offer holds. `endsOn` is the exclusive
 * Monday, and "until Monday" reads as "Monday included", which it is not.
 * A civil date, so formatted in UTC: the device's zone could move it a day.
 */
export function offerLastDayLabel(endsOn: string): string {
  return DAY.format(new Date(`${addDays(endsOn, -1)}T00:00:00Z`));
}
