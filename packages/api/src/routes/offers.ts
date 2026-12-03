import { offerWeekEnd, type WeeklyOffers } from "@sticker-collector/shared";
import { Hono } from "hono";
import { db } from "../db/client";
import { currentOfferWeek, weeklyOfferItems } from "../lib/offers";
import { requireAuth } from "../middleware/require-auth";

export const offerRoutes = new Hono<{ Bindings: Env; Variables: { userId: string } }>();

offerRoutes.use("*", requireAuth);

/**
 * GET /api/offers — this week's half-price unlocks.
 *
 * A GET that may write: the first read of a week deals the draw. That is safe
 * to repeat — a second read finds the week already dealt and writes nothing —
 * which is the property a GET actually owes its caller.
 */
offerRoutes.get("/", async (c) => {
  const database = db(c.env);
  const userId = c.get("userId");

  const weekStart = await currentOfferWeek(database, userId);
  if (!weekStart) return c.json({ error: "not found" }, 404);

  const body: WeeklyOffers = {
    weekStart,
    endsOn: offerWeekEnd(weekStart),
    items: await weeklyOfferItems(database, c.env.DB, userId, weekStart),
  };
  return c.json(body);
});
