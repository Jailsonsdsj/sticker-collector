import {
  createPuzzleSchema,
  gridFor,
  type Puzzle,
  updatePuzzleSchema,
} from "@sticker-collector/shared";
import { and, eq, isNull, sql } from "drizzle-orm";
import { Hono } from "hono";
import { db } from "../db/client";
import { puzzle, puzzlePiece } from "../db/schema";
import { toVocabulary, vocabularyColumns } from "../lib/vocabulary";
import { idempotency } from "../middleware/idempotency";
import { requireAuth } from "../middleware/require-auth";

/**
 * Puzzles: create, list, read, edit. Buying is `puzzlePurchases.ts` (P9-05).
 *
 * Deletion is **soft**, and not by preference. `ledger.puzzle_id` is a foreign
 * key and the ledger is append-only by trigger, so the coins spent inside a
 * puzzle must stay spent and the row they point at has to survive. The same
 * constraint that makes album deletion soft.
 */
export const puzzleRoutes = new Hono<{ Bindings: Env; Variables: { userId: string } }>();

puzzleRoutes.use("*", requireAuth);

/** The set a user can see: theirs, not deleted. */
export function livePuzzles(userId: string) {
  return and(eq(puzzle.userId, userId), isNull(puzzle.deletedAt));
}

type PuzzleRow = typeof puzzle.$inferSelect;

/** The row as the client reads it: 0/1 becomes a boolean, and the owned count
 *  travels with it because both the list and the board need it. */
function toPuzzle(row: PuzzleRow, ownedCount: number): Puzzle {
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    imageKey: row.imageKey,
    imageWidth: row.imageWidth,
    imageHeight: row.imageHeight,
    unlockPrice: row.unlockPrice,
    piecePrice: row.piecePrice,
    randomPrice: row.randomPrice,
    rows: row.rows,
    cols: row.cols,
    hideLocked: row.hideLocked === 1,
    vocabulary: toVocabulary(row),
    unlockedAt: row.unlockedAt,
    completedAt: row.completedAt,
    sealedAt: row.sealedAt,
    createdAt: row.createdAt,
    ownedCount,
  };
}

/**
 * POST /api/puzzles — create one, sealed.
 *
 * There is no separate seal step and there cannot be one: `puzzle_frozen`
 * blocks every change to the grid, the image and the prices the moment
 * `sealed_at` is set, and it is set here. A "create then configure" flow could
 * never write the second half.
 *
 * The author picks a piece **count**; the row stores the **grid**. Deriving it
 * once, here, means the board never has to agree with `gridFor()` at read time
 * — and a change to that function can never re-cut a puzzle that already has
 * pieces bought.
 */
puzzleRoutes.post("/", idempotency, async (c) => {
  const parsed = createPuzzleSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: "bad request", issues: parsed.error.issues }, 400);
  }

  const input = parsed.data;
  // The grid follows the picture: 48 pieces of a wide photo cut 6×8, not 8×6.
  const grid = gridFor(input.pieces, { width: input.imageWidth, height: input.imageHeight });
  const now = new Date().toISOString();

  const row: typeof puzzle.$inferInsert = {
    id: crypto.randomUUID(),
    userId: c.get("userId"),
    title: input.title,
    description: input.description ?? null,
    imageKey: input.imageKey,
    imageWidth: input.imageWidth,
    imageHeight: input.imageHeight,
    unlockPrice: input.unlockPrice,
    piecePrice: input.piecePrice,
    randomPrice: input.randomPrice ?? 0,
    rows: grid.rows,
    cols: grid.cols,
    hideLocked: input.hideLocked ? 1 : 0,
    ...vocabularyColumns(input.vocabulary),
    unlockedAt: null,
    completedAt: null,
    sealedAt: now,
    createdAt: now,
    deletedAt: null,
  };

  const created = await db(c.env).insert(puzzle).values(row).returning().get();
  // Nothing is written to `puzzle_piece`: absence of a row IS locked, so a new
  // puzzle owns nothing and the board derives every piece from the grid.
  return c.json(toPuzzle(created, 0), 201);
});

/**
 * GET /api/puzzles — the listing.
 *
 * The owned count comes from a grouped count rather than N queries: the Albums
 * tab shows every puzzle at once, and a query per row is the shape that gets
 * slow exactly when someone has enough puzzles to care.
 */
puzzleRoutes.get("/", async (c) => {
  const database = db(c.env);
  const rows = await database
    .select()
    .from(puzzle)
    .where(livePuzzles(c.get("userId")));

  const counts = new Map<string, number>();
  if (rows.length > 0) {
    // Joined and scoped rather than counting every piece row in the database.
    // The map lookup below would ignore the strays anyway, which is exactly why
    // it is worth being right here: a correct answer by accident stops being
    // correct the moment someone reuses the query.
    const owned = await database
      .select({ puzzleId: puzzlePiece.puzzleId, owned: sql<number>`COUNT(*)` })
      .from(puzzlePiece)
      .innerJoin(puzzle, eq(puzzle.id, puzzlePiece.puzzleId))
      .where(livePuzzles(c.get("userId")))
      .groupBy(puzzlePiece.puzzleId);
    for (const entry of owned) counts.set(entry.puzzleId, entry.owned);
  }

  return c.json(rows.map((row) => toPuzzle(row, counts.get(row.id) ?? 0)));
});

/**
 * GET /api/puzzles/:id — the board.
 *
 * Carries the owned indexes rather than a row per piece: the client already
 * knows the grid, and "which of these 144 are mine" is a list of small integers
 * against 144 objects with timestamps nobody draws.
 */
puzzleRoutes.get("/:id", async (c) => {
  const database = db(c.env);
  const id = c.req.param("id");

  const row = await database
    .select()
    .from(puzzle)
    .where(and(eq(puzzle.id, id), livePuzzles(c.get("userId"))))
    .get();
  if (!row) return c.json({ error: "puzzle not found" }, 404);

  const owned = await database
    .select({ pieceIndex: puzzlePiece.pieceIndex })
    .from(puzzlePiece)
    .where(eq(puzzlePiece.puzzleId, id));
  const ownedPieces = owned.map((piece) => piece.pieceIndex).sort((a, b) => a - b);

  return c.json({ ...toPuzzle(row, ownedPieces.length), ownedPieces });
});

/**
 * PATCH /api/puzzles/:id — the words and the prices.
 *
 * A partial patch: only what is sent is written, so renaming a puzzle leaves
 * its economics alone. An empty body is a no-op that returns the row, not a
 * 400 — "change nothing" is a coherent request and the client need not diff.
 *
 * The grid and the image are not here and cannot be. `puzzle_frozen` still
 * refuses them at the database, and this route never offers them, so the two
 * agree rather than one quietly working around the other. `updatePuzzleSchema`
 * is strict, so a client that sends `rows` gets a 400 naming the field instead
 * of a silent no-op.
 *
 * Prices ARE editable, by decision (migration 0018). The cost is written down
 * there and on the schema: `puzzleSpend` reads the current prices, so
 * re-pricing a part-built puzzle changes what it reports having cost. The
 * ledger still holds what was actually charged.
 */
puzzleRoutes.patch("/:id", idempotency, async (c) => {
  const parsed = updatePuzzleSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: "bad request", issues: parsed.error.issues }, 400);
  }

  const input = parsed.data;
  const patch: Partial<typeof puzzle.$inferInsert> = {};
  // Field by field, and `undefined` is not `null`: omitting a description
  // leaves it alone, while sending null clears it. Spreading the parsed object
  // would write `undefined` over columns nobody mentioned.
  if (input.title !== undefined) patch.title = input.title;
  if (input.description !== undefined) patch.description = input.description ?? null;
  if (input.unlockPrice !== undefined) patch.unlockPrice = input.unlockPrice;
  if (input.piecePrice !== undefined) patch.piecePrice = input.piecePrice;
  if (input.randomPrice !== undefined) patch.randomPrice = input.randomPrice;
  if (input.vocabulary !== undefined) Object.assign(patch, vocabularyColumns(input.vocabulary));

  const database = db(c.env);
  const id = c.req.param("id");

  if (Object.keys(patch).length > 0) {
    const updated = await database
      .update(puzzle)
      .set(patch)
      .where(and(eq(puzzle.id, id), livePuzzles(c.get("userId"))))
      .returning({ id: puzzle.id });
    if (updated.length === 0) return c.json({ error: "puzzle not found" }, 404);
  }

  const row = await database
    .select()
    .from(puzzle)
    .where(and(eq(puzzle.id, id), livePuzzles(c.get("userId"))))
    .get();
  if (!row) return c.json({ error: "puzzle not found" }, 404);

  const owned = await database
    .select({ n: sql<number>`count(*)` })
    .from(puzzlePiece)
    .where(eq(puzzlePiece.puzzleId, id))
    .get();

  return c.json(toPuzzle(row, owned?.n ?? 0));
});

/**
 * DELETE /api/puzzles/:id — soft, like an album.
 *
 * The row and its pieces stay; the coins they cost stay in the ledger, which
 * points at this id and cannot be rewritten.
 */
puzzleRoutes.delete("/:id", idempotency, async (c) => {
  const deleted = await db(c.env)
    .update(puzzle)
    .set({ deletedAt: new Date().toISOString() })
    .where(and(eq(puzzle.id, c.req.param("id")), livePuzzles(c.get("userId"))))
    .returning({ id: puzzle.id });

  if (deleted.length === 0) return c.json({ error: "puzzle not found" }, 404);
  return c.json({ deleted: deleted.length });
});
