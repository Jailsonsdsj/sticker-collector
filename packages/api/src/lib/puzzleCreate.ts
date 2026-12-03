import { type CreatePuzzle, gridFor } from "@sticker-collector/shared";
import { and, eq, isNull } from "drizzle-orm";
import type { Db } from "../db/client";
import { puzzle, vocabularyWord } from "../db/schema";
import { vocabularyColumns } from "./vocabulary";

type PuzzleRow = typeof puzzle.$inferSelect;

export type CreateOutcome =
  | { ok: true; row: PuzzleRow }
  | { ok: false; status: 409; body: { error: string } };

/**
 * Creates a puzzle, **with its word**.
 *
 * Two ways in, and exactly one applies:
 *
 * - **From the bank** (`vocabularyWordId`). The puzzle insert is *conditional
 *   on the word still being free* and copies the entry from the bank row in the
 *   same statement; the claim follows in the same batch. D1 runs a batch as one
 *   transaction and batches one after another, so two pictures racing for the
 *   last word cannot both get it — the second insert matches nothing and is
 *   told so (409), with nothing written.
 * - **By hand** (`vocabulary`), only when the bank has nothing free. The word
 *   is recorded in the bank as linked, so the Stats tab counts it.
 */
export async function createPuzzle(
  database: Db,
  d1: D1Database,
  userId: string,
  input: CreatePuzzle,
): Promise<CreateOutcome> {
  // The grid follows the picture: 48 pieces of a wide photo cut 6×8, not 8×6.
  const grid = gridFor(input.pieces, { width: input.imageWidth, height: input.imageHeight });
  const now = new Date().toISOString();
  const id = crypto.randomUUID();

  const base = {
    id,
    userId,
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
    sealedAt: now,
    createdAt: now,
  };

  if (input.vocabularyWordId !== undefined) {
    const wordId = input.vocabularyWordId;
    const [inserted] = await d1.batch([
      d1
        .prepare(
          `INSERT INTO puzzle (id, user_id, title, description, image_key, image_width, image_height,
             unlock_price, piece_price, random_price, rows, cols, hide_locked,
             vocab_language, vocab_word, vocab_meaning, vocab_example, vocab_synonym, vocab_translation,
             sealed_at, created_at)
           SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13,
             w.language, w.word, w.meaning, w.example, w.synonym,
             CASE WHEN w.language = 'pt' THEN NULL ELSE w.translation END,
             ?14, ?15
           FROM vocabulary_word w
           WHERE w.id = ?16 AND w.user_id = ?2 AND w.puzzle_id IS NULL`,
        )
        .bind(
          base.id,
          base.userId,
          base.title,
          base.description,
          base.imageKey,
          base.imageWidth,
          base.imageHeight,
          base.unlockPrice,
          base.piecePrice,
          base.randomPrice,
          base.rows,
          base.cols,
          base.hideLocked,
          base.sealedAt,
          base.createdAt,
          wordId,
        ),
      d1
        .prepare(
          `UPDATE vocabulary_word SET puzzle_id = ?1
           WHERE id = ?2 AND puzzle_id IS NULL AND EXISTS (SELECT 1 FROM puzzle WHERE id = ?1)`,
        )
        .bind(id, wordId),
    ]);
    if (inserted?.meta.changes !== 1) {
      return { ok: false, status: 409, body: { error: "word taken" } };
    }
  } else {
    // By hand only when the bank is empty — otherwise the bank's next word is
    // the one this puzzle should have had.
    const free = await database
      .select({ id: vocabularyWord.id })
      .from(vocabularyWord)
      .where(and(eq(vocabularyWord.userId, userId), isNull(vocabularyWord.puzzleId)))
      .limit(1)
      .get();
    if (free) return { ok: false, status: 409, body: { error: "words available" } };

    const columns = vocabularyColumns(input.vocabulary);
    await database.batch([
      database
        .insert(puzzle)
        .values({ ...base, ...columns, unlockedAt: null, completedAt: null, deletedAt: null }),
      database.insert(vocabularyWord).values({
        id: crypto.randomUUID(),
        userId,
        language: columns.vocabLanguage ?? "en",
        word: (columns.vocabWord ?? "").trim(),
        meaning: columns.vocabMeaning ?? null,
        example: columns.vocabExample ?? null,
        synonym: columns.vocabSynonym ?? null,
        translation: columns.vocabTranslation ?? null,
        puzzleId: id,
        createdAt: now,
      }),
    ]);
  }

  const row = await database.select().from(puzzle).where(eq(puzzle.id, id)).get();
  if (!row) return { ok: false, status: 409, body: { error: "word taken" } };
  return { ok: true, row };
}
