import {
  type FillWordsResult,
  type ImportVocabularyResult,
  importVocabularySchema,
  type VocabularyStats,
} from "@sticker-collector/shared";
import { Hono } from "hono";
import { db } from "../db/client";
import { availableWords, bankStats, fillWordless, importWords } from "../lib/vocabularyBank";
import { idempotency } from "../middleware/idempotency";
import { requireAuth } from "../middleware/require-auth";

export const vocabularyRoutes = new Hono<{ Bindings: Env; Variables: { userId: string } }>();

vocabularyRoutes.use("*", requireAuth);

/** The most words the puzzle form previews at once — a batch of pictures. */
const MAX_PREVIEW = 50;

/**
 * POST /api/vocabulary/import — add words to the bank.
 *
 * The CSV is parsed in the browser (the Worker has 10 ms); this takes the
 * entries, at most 200 per call, and skips duplicates.
 */
vocabularyRoutes.post("/import", idempotency, async (c) => {
  const parsed = importVocabularySchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: "bad request", issues: parsed.error.issues }, 400);
  }
  const body: ImportVocabularyResult = await importWords(
    db(c.env),
    c.env.DB,
    c.get("userId"),
    parsed.data.words,
  );
  return c.json(body, 201);
});

/**
 * GET /api/vocabulary/available?limit=N — the next N words to be handed out,
 * oldest first. What the puzzle form shows beside each picture before it is
 * created; the claim itself happens when the puzzle is.
 */
vocabularyRoutes.get("/available", async (c) => {
  const requested = Number(c.req.query("limit") ?? "1");
  const limit = Number.isInteger(requested) ? Math.min(Math.max(requested, 1), MAX_PREVIEW) : 1;
  return c.json(await availableWords(db(c.env), c.get("userId"), limit));
});

/**
 * POST /api/vocabulary/fill — give a bank word to every puzzle that has none,
 * oldest puzzle first, until the bank runs out. Nothing to fill is not an
 * error: it answers `{ filled: 0 }`.
 */
vocabularyRoutes.post("/fill", idempotency, async (c) => {
  const body: FillWordsResult = await fillWordless(c.env.DB, c.get("userId"));
  return c.json(body);
});

/** GET /api/vocabulary/stats — available vs linked, for the Stats tab. */
vocabularyRoutes.get("/stats", async (c) => {
  const body: VocabularyStats = await bankStats(c.env.DB, c.get("userId"));
  return c.json(body);
});
