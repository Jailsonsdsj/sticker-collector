import {
  type OfferKind,
  offerPrice,
  offerWeekStart,
  todayIn,
  unlockInputSchema,
  WEEKLY_OFFER_COUNT,
  type WeeklyOfferItem,
} from "@sticker-collector/shared";
import { and, eq, isNull } from "drizzle-orm";
import type { Db } from "../db/client";
import { album, puzzle, weeklyOffer } from "../db/schema";
import { timeZoneOf } from "./user";

/**
 * The weekly offer: draw, read, and price.
 *
 * The draw is **lazy** — there is no cron. The first read of a week deals it,
 * and every later read tops it back up to eight if there were fewer locked
 * items than that when it was dealt. Every write is `INSERT OR IGNORE` against
 * the slot and item uniques, so two first-reads racing each other leave one
 * draw, not two.
 */

type OfferRow = { slot: number; albumId: string | null; puzzleId: string | null };

/** The Monday of the user's current week, or null if the user is gone. */
export async function currentOfferWeek(database: Db, userId: string): Promise<string | null> {
  const timeZone = await timeZoneOf(database, userId);
  return timeZone ? offerWeekStart(todayIn(timeZone)) : null;
}

function rowsFor(database: Db, userId: string, weekStart: string): Promise<OfferRow[]> {
  return database
    .select({
      slot: weeklyOffer.slot,
      albumId: weeklyOffer.albumId,
      puzzleId: weeklyOffer.puzzleId,
    })
    .from(weeklyOffer)
    .where(and(eq(weeklyOffer.userId, userId), eq(weeklyOffer.weekStart, weekStart)))
    .all();
}

/** Fisher–Yates on the platform's CSPRNG. Cheap at shelf sizes, well inside
 *  the 10 ms budget, and not `Math.random` — which is fine, but there is no
 *  reason to reach for the weaker one. */
function shuffle<T>(items: T[]): T[] {
  const out = [...items];
  const rand = new Uint32Array(out.length);
  crypto.getRandomValues(rand);
  for (let i = out.length - 1; i > 0; i--) {
    const j = (rand[i] ?? 0) % (i + 1);
    [out[i], out[j]] = [out[j] as T, out[i] as T];
  }
  return out;
}

/**
 * Deals this week's offer if it is short, and returns what is still locked in
 * it, priced.
 */
export async function weeklyOfferItems(
  database: Db,
  d1: D1Database,
  userId: string,
  weekStart: string,
): Promise<WeeklyOfferItem[]> {
  let rows = await rowsFor(database, userId, weekStart);

  if (rows.length < WEEKLY_OFFER_COUNT) {
    const [albums, puzzles] = await Promise.all([
      database
        .select({ id: album.id })
        .from(album)
        .where(and(eq(album.userId, userId), isNull(album.deletedAt), isNull(album.unlockedAt)))
        .all(),
      database
        .select({ id: puzzle.id })
        .from(puzzle)
        .where(and(eq(puzzle.userId, userId), isNull(puzzle.deletedAt), isNull(puzzle.unlockedAt)))
        .all(),
    ]);
    const taken = new Set(rows.map((r) => r.albumId ?? r.puzzleId));
    const pool: { kind: OfferKind; id: string }[] = [
      ...albums.map((a) => ({ kind: "album" as const, id: a.id })),
      ...puzzles.map((p) => ({ kind: "puzzle" as const, id: p.id })),
    ].filter((item) => !taken.has(item.id));

    const usedSlots = new Set(rows.map((r) => r.slot));
    const freeSlots = Array.from({ length: WEEKLY_OFFER_COUNT }, (_, i) => i).filter(
      (s) => !usedSlots.has(s),
    );
    const dealt = shuffle(pool).slice(0, freeSlots.length);

    if (dealt.length > 0) {
      const now = new Date().toISOString();
      await d1.batch(
        dealt.map((item, i) =>
          d1
            .prepare(
              `INSERT OR IGNORE INTO weekly_offer (id, user_id, week_start, slot, album_id, puzzle_id, created_at)
               VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)`,
            )
            .bind(
              crypto.randomUUID(),
              userId,
              weekStart,
              freeSlots[i],
              item.kind === "album" ? item.id : null,
              item.kind === "puzzle" ? item.id : null,
              now,
            ),
        ),
      );
      // Re-read rather than trust what was sent: a racing request may have won
      // some of those slots with a different draw.
      rows = await rowsFor(database, userId, weekStart);
    }
  }

  return priced(database, userId, rows);
}

/** The offered items that are still locked and still exist, with both prices. */
async function priced(database: Db, userId: string, rows: OfferRow[]): Promise<WeeklyOfferItem[]> {
  const albumIds = new Set(rows.flatMap((r) => (r.albumId ? [r.albumId] : [])));
  const puzzleIds = new Set(rows.flatMap((r) => (r.puzzleId ? [r.puzzleId] : [])));
  if (albumIds.size + puzzleIds.size === 0) return [];

  const [albums, puzzles] = await Promise.all([
    database
      .select({ id: album.id, unlockPrice: album.unlockPrice })
      .from(album)
      .where(and(eq(album.userId, userId), isNull(album.deletedAt), isNull(album.unlockedAt)))
      .all(),
    database
      .select({ id: puzzle.id, unlockPrice: puzzle.unlockPrice })
      .from(puzzle)
      .where(and(eq(puzzle.userId, userId), isNull(puzzle.deletedAt), isNull(puzzle.unlockedAt)))
      .all(),
  ]);

  const item = (kind: OfferKind, id: string, unlockPrice: number): WeeklyOfferItem => ({
    kind,
    id,
    unlockPrice,
    offerPrice: offerPrice(unlockPrice),
  });
  return [
    ...albums.filter((a) => albumIds.has(a.id)).map((a) => item("album", a.id, a.unlockPrice)),
    ...puzzles.filter((p) => puzzleIds.has(p.id)).map((p) => item("puzzle", p.id, p.unlockPrice)),
  ];
}

/**
 * What unlocking this item costs right now: the offer price if it is in this
 * week's draw, the sealed unlock price otherwise.
 *
 * Reads the draw, never deals it. An item that was not dealt yet was never
 * shown at half price, so there is no promise to keep.
 */
export async function unlockCharge(
  database: Db,
  userId: string,
  kind: OfferKind,
  id: string,
  unlockPrice: number,
): Promise<number> {
  const weekStart = await currentOfferWeek(database, userId);
  if (!weekStart) return unlockPrice;
  const match = await database
    .select({ id: weeklyOffer.id })
    .from(weeklyOffer)
    .where(
      and(
        eq(weeklyOffer.userId, userId),
        eq(weeklyOffer.weekStart, weekStart),
        eq(kind === "album" ? weeklyOffer.albumId : weeklyOffer.puzzleId, id),
      ),
    )
    .get();
  return match ? offerPrice(unlockPrice) : unlockPrice;
}

export type UnlockPrice =
  | { ok: true; price: number }
  | { ok: false; status: 400 | 409; body: { error: string; price?: number } };

/**
 * Everything an unlock route needs to know about the price, in one call: what
 * to charge, and whether the user agreed to it.
 */
export async function priceUnlock(
  database: Db,
  userId: string,
  request: { text: () => Promise<string> },
  kind: OfferKind,
  id: string,
  unlockPrice: number,
): Promise<UnlockPrice> {
  const shown = await shownPrice(request);
  if (shown === "invalid") return { ok: false, status: 400, body: { error: "bad request" } };
  const price = await unlockCharge(database, userId, kind, id, unlockPrice);
  if (shown !== undefined && shown !== price) {
    // The offer turned over between showing the price and paying it — or the
    // other way round. Nothing is spent; the client re-reads and asks again.
    return { ok: false, status: 409, body: { error: "price changed", price } };
  }
  return { ok: true, price };
}

/**
 * Reads the optional `{ price }` an unlock may carry — the price the user was
 * shown. Returns undefined when absent (charge the server's price), or the
 * string "invalid" for a body that is there but malformed.
 */
export async function shownPrice(request: {
  text: () => Promise<string>;
}): Promise<number | undefined | "invalid"> {
  const text = await request.text();
  if (text.trim() === "") return undefined;
  try {
    const parsed = unlockInputSchema.safeParse(JSON.parse(text) as unknown);
    return parsed.success ? parsed.data.price : "invalid";
  } catch {
    return "invalid";
  }
}
