import { type AvailableWord, type Vocabulary, wordKey } from "@sticker-collector/shared";
import { and, asc, eq, isNull } from "drizzle-orm";
import type { Db } from "../db/client";
import { vocabularyWord } from "../db/schema";

/**
 * The word bank's reads and writes.
 *
 * Every claim of a word happens inside the puzzle-create batch (see
 * `routes/puzzles.ts`); this module holds what does not have to be atomic with
 * anything else.
 */

/** D1 binds at most 100 parameters per statement; a bank row is 10 columns. */
const ROWS_PER_INSERT = 10;

/** The oldest available words, in the order they will be handed out. */
export async function availableWords(
  database: Db,
  userId: string,
  limit: number,
): Promise<AvailableWord[]> {
  const rows = await database
    .select()
    .from(vocabularyWord)
    .where(and(eq(vocabularyWord.userId, userId), isNull(vocabularyWord.puzzleId)))
    .orderBy(asc(vocabularyWord.createdAt), asc(vocabularyWord.id))
    .limit(limit)
    .all();
  return rows.map((row) => ({
    id: row.id,
    language: row.language === "pt" ? "pt" : "en",
    word: row.word,
    meaning: row.meaning,
    example: row.example,
    synonym: row.synonym,
    translation: row.language === "pt" ? null : row.translation,
  }));
}

/** How many words wait in the bank, and how many are given to a live puzzle. */
export async function bankStats(
  d1: D1Database,
  userId: string,
): Promise<{ available: number; linked: number }> {
  const row = await d1
    .prepare(
      `SELECT
         COALESCE(SUM(CASE WHEN w.puzzle_id IS NULL THEN 1 ELSE 0 END), 0) AS available,
         COALESCE(SUM(CASE WHEN w.puzzle_id IS NOT NULL AND p.deleted_at IS NULL THEN 1 ELSE 0 END), 0) AS linked
       FROM vocabulary_word w
       LEFT JOIN puzzle p ON p.id = w.puzzle_id
       WHERE w.user_id = ?`,
    )
    .bind(userId)
    .first<{ available: number; linked: number }>();
  return { available: row?.available ?? 0, linked: row?.linked ?? 0 };
}

/**
 * Adds words to the bank, skipping any already there.
 *
 * A duplicate is the same word in the same language, ignoring case and
 * surrounding space — whether it is waiting in the bank, already given to a
 * puzzle, or repeated within this same import. Importing the same file twice
 * therefore adds nothing the second time.
 *
 * `createdAt` is spaced a millisecond apart, in file order: "oldest first" is
 * how words are handed out, so the order of the file must survive the insert.
 */
export async function importWords(
  database: Db,
  d1: D1Database,
  userId: string,
  words: Vocabulary[],
): Promise<{ imported: number; duplicates: number }> {
  const existing = await database
    .select({ language: vocabularyWord.language, word: vocabularyWord.word })
    .from(vocabularyWord)
    .where(eq(vocabularyWord.userId, userId))
    .all();
  const seen = new Set(existing.map((row) => wordKey(row.language, row.word)));

  const fresh: Vocabulary[] = [];
  for (const entry of words) {
    if (!entry.word) continue;
    const key = wordKey(entry.language, entry.word);
    if (seen.has(key)) continue;
    seen.add(key);
    fresh.push(entry);
  }

  const start = Date.now();
  const rows = fresh.map((entry, i) => [
    crypto.randomUUID(),
    userId,
    entry.language,
    (entry.word ?? "").trim(),
    entry.meaning,
    entry.example,
    entry.synonym,
    entry.language === "en" ? entry.translation : null,
    null,
    new Date(start + i).toISOString(),
  ]);

  const statements: D1PreparedStatement[] = [];
  for (let i = 0; i < rows.length; i += ROWS_PER_INSERT) {
    const chunk = rows.slice(i, i + ROWS_PER_INSERT);
    statements.push(
      d1
        .prepare(
          `INSERT INTO vocabulary_word (id, user_id, language, word, meaning, example, synonym, translation, puzzle_id, created_at)
           VALUES ${chunk.map(() => "(?,?,?,?,?,?,?,?,?,?)").join(",")}`,
        )
        .bind(...chunk.flat()),
    );
  }
  if (statements.length > 0) await d1.batch(statements);

  return { imported: fresh.length, duplicates: words.length - fresh.length };
}

/** Returns a deleted puzzle's word to the bank, so the next picture can have it. */
export function releaseWordStatement(d1: D1Database, puzzleId: string): D1PreparedStatement {
  return d1
    .prepare("UPDATE vocabulary_word SET puzzle_id = NULL WHERE puzzle_id = ?")
    .bind(puzzleId);
}
