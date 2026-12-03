import { z } from "zod";
import { addDays, type LocalDate, weekdayOf } from "./recurrence";

/**
 * The weekly offer: every week, a handful of locked things on the shelf —
 * albums and puzzles, one pool — unlock at half price.
 *
 * **Only the unlock price is discounted.** Everything inside a sealed album or
 * puzzle (tier prices, the random pull, piece prices) is part of the seal and
 * stays exactly as written. The offer changes what opening the door costs,
 * never the economy behind it.
 */

/** How many locked items are on offer each week. */
export const WEEKLY_OFFER_COUNT = 8;

/** Percentage off the unlock price. */
export const OFFER_DISCOUNT_PERCENT = 50;

/**
 * What an offered unlock costs. Integer coins, **rounded down**: a 75-coin
 * album on offer is 37, never 37.5 and never 38 — the offer should never cost
 * more than the half it advertises.
 */
export function offerPrice(unlockPrice: number): number {
  return Math.floor((unlockPrice * (100 - OFFER_DISCOUNT_PERCENT)) / 100);
}

/**
 * The Monday that starts the week holding `date`. Weeks are Monday-first, like
 * every other week in the app, and `date` is already the user's civil date —
 * so the offer turns over at midnight on Monday *where the user is*.
 */
export function offerWeekStart(date: LocalDate): LocalDate {
  return addDays(date, -weekdayOf(date));
}

/** The first day that is no longer this week: the next Monday. */
export function offerWeekEnd(weekStart: LocalDate): LocalDate {
  return addDays(weekStart, 7);
}

export const offerKindSchema = z.enum(["album", "puzzle"]);
export type OfferKind = z.infer<typeof offerKindSchema>;

export const weeklyOfferItemSchema = z.object({
  kind: offerKindSchema,
  id: z.string(),
  unlockPrice: z.number().int().nonnegative(),
  offerPrice: z.number().int().nonnegative(),
});
export type WeeklyOfferItem = z.infer<typeof weeklyOfferItemSchema>;

/**
 * This week's offer, as the shelf reads it. `items` lists only what is still
 * locked: an offered item that has been unlocked keeps its place in the draw
 * (so unlocking one does not deal a new one) but has nothing left to discount.
 */
export const weeklyOffersSchema = z.object({
  weekStart: z.string(),
  /** The Monday it ends on — exclusive. */
  endsOn: z.string(),
  items: z.array(weeklyOfferItemSchema),
});
export type WeeklyOffers = z.infer<typeof weeklyOffersSchema>;

/**
 * The optional body of an unlock: the price the user was shown.
 *
 * An offer ends at midnight on Monday, and a confirm dialog opened at 23:59 on
 * Sunday must not charge full price at 00:00 for a click that agreed to half.
 * When `price` is sent and no longer matches, the unlock is refused (409) and
 * nothing is spent — the ledger is append-only, so asking first is the only
 * way to be fair. Absent, the server charges its own price, as it always did.
 */
export const unlockInputSchema = z
  .object({ price: z.number().int().nonnegative().optional() })
  .strict();
export type UnlockInput = z.infer<typeof unlockInputSchema>;
