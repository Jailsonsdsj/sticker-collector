import { env } from "cloudflare:test";
import {
  offerWeekStart,
  todayIn,
  WEEKLY_OFFER_COUNT,
  type WeeklyOffers,
} from "@sticker-collector/shared";
import { beforeEach, describe, expect, it } from "vitest";
import app from "../src/index";

/**
 * The weekly offer: eight locked albums and puzzles, drawn once a week, unlock
 * at half price. The draw is stored, so the assertions here are about it
 * holding still — across reads, across racing first-reads, across unlocks.
 */

let token: string;
let userId: string;

async function makeUser() {
  const id = crypto.randomUUID();
  await env.DB.prepare(
    "INSERT INTO user (id,auth_key_hash,kdf_salt,kdf_iterations,timezone,created_at) VALUES (?,?,?,?,?,?)",
  )
    .bind(id, "h", "s", 600000, "UTC", "2026-07-01T00:00:00Z")
    .run();
  const { sign } = await import("hono/jwt");
  const iat = Math.floor(Date.now() / 1000);
  userId = id;
  token = await sign({ sub: id, iat, exp: iat + 3600 }, env.TOKEN_SIGNING_KEY, "HS256");
}

const key = (n: number) => `img/${n.toString(16).padStart(64, "0")}.jpg`;
const now = () => new Date().toISOString();

async function lockedAlbum(unlockPrice = 100): Promise<string> {
  const id = crypto.randomUUID();
  await env.DB.prepare(
    `INSERT INTO album (id,user_id,title,cover_key,unlock_price,random_price,
       price_common,price_rare,price_epic,price_legendary,
       odds_common,odds_rare,odds_epic,odds_legendary,sealed_at,created_at)
     VALUES (?,?,?,?,?,10,1,2,3,4,60,25,12,3,?,?)`,
  )
    .bind(id, userId, "Album", key(1), unlockPrice, now(), now())
    .run();
  return id;
}

async function lockedPuzzle(unlockPrice = 100): Promise<string> {
  const id = crypto.randomUUID();
  await env.DB.prepare(
    `INSERT INTO puzzle (id,user_id,title,image_key,unlock_price,piece_price,rows,cols,sealed_at,created_at)
     VALUES (?,?,?,?,?,5,2,2,?,?)`,
  )
    .bind(id, userId, "Puzzle", key(2), unlockPrice, now(), now())
    .run();
  return id;
}

async function earn(coins: number) {
  await env.DB.prepare(
    "INSERT INTO ledger (id,user_id,amount_coins,reason,created_at) VALUES (?,?,?,'task_reward',?)",
  )
    .bind(crypto.randomUUID(), userId, coins, now())
    .run();
}

const call = (method: string, path: string, body?: unknown) =>
  app.fetch(
    new Request(`http://localhost${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
    env,
  );

async function offers(): Promise<WeeklyOffers> {
  const res = await call("GET", "/api/offers");
  expect(res.status).toBe(200);
  return (await res.json()) as WeeklyOffers;
}

const drawnRows = async () =>
  (
    await env.DB.prepare("SELECT COUNT(*) AS v FROM weekly_offer WHERE user_id = ?")
      .bind(userId)
      .first<{ v: number }>()
  )?.v ?? 0;

const spent = async (reason: string) =>
  (
    await env.DB.prepare("SELECT amount_coins AS v FROM ledger WHERE user_id = ? AND reason = ?")
      .bind(userId, reason)
      .first<{ v: number }>()
  )?.v ?? null;

beforeEach(makeUser);

describe("the weekly draw", () => {
  it("puts eight locked items on offer, from albums and puzzles together", async () => {
    for (let i = 0; i < 6; i++) await lockedAlbum();
    for (let i = 0; i < 6; i++) await lockedPuzzle();

    const week = await offers();

    expect(week.items).toHaveLength(WEEKLY_OFFER_COUNT);
    expect(new Set(week.items.map((i) => i.id)).size).toBe(WEEKLY_OFFER_COUNT);
  });

  it("prices every offered item at half its unlock price", async () => {
    await lockedAlbum(250);
    await lockedPuzzle(75);

    const week = await offers();

    const prices = week.items.map((i) => [i.unlockPrice, i.offerPrice]);
    expect(prices).toEqual(
      expect.arrayContaining([
        [250, 125],
        [75, 37],
      ]),
    );
  });

  it("holds still for the whole week", async () => {
    for (let i = 0; i < 12; i++) await lockedAlbum();

    const first = (await offers()).items.map((i) => i.id).sort();
    const second = (await offers()).items.map((i) => i.id).sort();

    expect(second).toEqual(first);
    expect(await drawnRows()).toBe(WEEKLY_OFFER_COUNT);
  });

  it("keeps one draw when two first reads race", async () => {
    for (let i = 0; i < 12; i++) await lockedAlbum();

    await Promise.all([offers(), offers(), offers()]);

    expect(await drawnRows()).toBe(WEEKLY_OFFER_COUNT);
  });

  it("never offers what is already unlocked, or deleted", async () => {
    const open = await lockedAlbum();
    await env.DB.prepare("UPDATE album SET unlocked_at = ? WHERE id = ?").bind(now(), open).run();
    const gone = await lockedAlbum();
    await env.DB.prepare("UPDATE album SET deleted_at = ? WHERE id = ?").bind(now(), gone).run();
    const kept = await lockedPuzzle();

    const week = await offers();

    expect(week.items.map((i) => i.id)).toEqual([kept]);
  });

  it("tops up to eight when there were fewer locked items at the draw", async () => {
    await lockedAlbum();
    expect((await offers()).items).toHaveLength(1);

    for (let i = 0; i < 10; i++) await lockedPuzzle();

    expect((await offers()).items).toHaveLength(WEEKLY_OFFER_COUNT);
  });

  it("does not deal a replacement when an offered item is unlocked", async () => {
    for (let i = 0; i < 12; i++) await lockedAlbum();
    const [first] = (await offers()).items;
    await earn(1000);

    await call("POST", `/api/albums/${first?.id}/unlock`);

    expect((await offers()).items).toHaveLength(WEEKLY_OFFER_COUNT - 1);
    expect(await drawnRows()).toBe(WEEKLY_OFFER_COUNT);
  });

  it("starts on the Monday of the user's week, and ends the Monday after", async () => {
    const week = await offers();
    expect(week.weekStart).toBe(offerWeekStart(todayIn("UTC")));
    expect(Date.parse(week.endsOn) - Date.parse(week.weekStart)).toBe(7 * 86_400_000);
  });
});

describe("unlocking at the offer price", () => {
  it("charges half for an offered album", async () => {
    const id = await lockedAlbum(300);
    await offers();
    await earn(1000);

    const res = await call("POST", `/api/albums/${id}/unlock`);

    expect(res.status).toBe(201);
    expect(((await res.json()) as { spentCoins: number }).spentCoins).toBe(150);
    expect(await spent("album_unlock")).toBe(-150);
  });

  it("charges half for an offered puzzle", async () => {
    const id = await lockedPuzzle(81);
    await offers();
    await earn(1000);

    const res = await call("POST", `/api/puzzles/${id}/unlock`);

    expect(res.status).toBe(201);
    expect(await spent("puzzle_unlock")).toBe(-40);
  });

  it("charges full price for what is not on offer", async () => {
    // Never drawn: nobody has read this week's offer, so it was never shown.
    const id = await lockedAlbum(300);
    await earn(1000);

    await call("POST", `/api/albums/${id}/unlock`);

    expect(await spent("album_unlock")).toBe(-300);
  });

  it("lets half the price be enough when the full price is not", async () => {
    const id = await lockedAlbum(300);
    await offers();
    await earn(150);

    const res = await call("POST", `/api/albums/${id}/unlock`);

    expect(res.status).toBe(201);
  });

  it("leaves the sealed unlock price as it was", async () => {
    const id = await lockedAlbum(300);
    await offers();
    await earn(1000);

    await call("POST", `/api/albums/${id}/unlock`);

    const row = await env.DB.prepare("SELECT unlock_price AS v FROM album WHERE id = ?")
      .bind(id)
      .first<{ v: number }>();
    expect(row?.v).toBe(300);
  });
});

describe("the price the user was shown", () => {
  it("unlocks when it matches", async () => {
    const id = await lockedAlbum(300);
    await offers();
    await earn(1000);

    const res = await call("POST", `/api/albums/${id}/unlock`, { price: 150 });

    expect(res.status).toBe(201);
  });

  it("refuses, spending nothing, when the offer has turned over", async () => {
    // Shown at half on Sunday night; by the time it is paid, the item is no
    // longer in the draw.
    const id = await lockedPuzzle(300);
    await earn(1000);

    const res = await call("POST", `/api/puzzles/${id}/unlock`, { price: 150 });

    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: "price changed", price: 300 });
    expect(await spent("puzzle_unlock")).toBeNull();
  });

  it("rejects a malformed body", async () => {
    const id = await lockedAlbum();
    await earn(1000);

    const res = await call("POST", `/api/albums/${id}/unlock`, { price: "half" });

    expect(res.status).toBe(400);
    expect(await spent("album_unlock")).toBeNull();
  });
});
