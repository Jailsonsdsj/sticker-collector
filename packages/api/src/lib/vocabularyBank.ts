import {
  type AvailableWord,
  type FillWordsResult,
  type Vocabulary,
  type VocabularyStats,
  wordKey,
} from "@sticker-collector/shared";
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

/**
 * A live puzzle with **no entry at all** — the ones made before every puzzle
 * had to carry a word. A puzzle with a meaning typed but no word is not one:
 * filling it would overwrite what was written.
 *
 * `COALESCE(trim(...))` rather than `IS NULL` because rows written before the
 * schema turned empty boxes into null may hold `''`.
 */
const wordlessPuzzle = (p: string) => `${p}.user_id = ?1 AND ${p}.deleted_at IS NULL
  AND COALESCE(trim(${p}.vocab_word), '') = ''
  AND COALESCE(trim(${p}.vocab_meaning), '') = ''
  AND COALESCE(trim(${p}.vocab_example), '') = ''
  AND COALESCE(trim(${p}.vocab_synonym), '') = ''
  AND COALESCE(trim(${p}.vocab_translation), '') = ''`;

/**
 * How many words wait in the bank, how many are given to a live puzzle, and
 * how many live puzzles have no word.
 */
export async function bankStats(d1: D1Database, userId: string): Promise<VocabularyStats> {
  const row = await d1
    .prepare(
      `SELECT
         COALESCE(SUM(CASE WHEN w.puzzle_id IS NULL THEN 1 ELSE 0 END), 0) AS available,
         COALESCE(SUM(CASE WHEN w.puzzle_id IS NOT NULL AND p.deleted_at IS NULL THEN 1 ELSE 0 END), 0) AS linked,
         (SELECT COUNT(*) FROM puzzle q WHERE ${wordlessPuzzle("q")}) AS wordless
       FROM vocabulary_word w
       LEFT JOIN puzzle p ON p.id = w.puzzle_id
       WHERE w.user_id = ?1`,
    )
    .bind(userId)
    .first<VocabularyStats>();
  return {
    available: row?.available ?? 0,
    linked: row?.linked ?? 0,
    wordless: row?.wordless ?? 0,
  };
}

/**
 * Gives a bank word to every puzzle that has none: the oldest puzzle takes
 * the oldest free word, the next the next, until one side runs out.
 *
 * **One batch, so one transaction.** Pairing happens in SQL rather than in the
 * Worker, which keeps it to four statements however many puzzles there are
 * (the free tier allows 50 queries an invocation) and leaves nothing to race:
 * a puzzle being created at the same moment claims its word either wholly
 * before or wholly after this.
 *
 * 1. **Release** any word still linked to a wordless puzzle. That happens when
 *    a word was cleared in the Edit sheet: the puzzle shows nothing, so the
 *    word is not on it, and keeping it linked would let the puzzle end up with
 *    two. It goes back to the bank in its old place, and may well come back
 *    to the same puzzle.
 * 2. **Claim** — pair wordless puzzles and free words by their positions, both
 *    ordered (created_at, id), the order `availableWords` hands words out in.
 * 3. **Copy** each claimed entry onto its puzzle — the puzzle keeps its own
 *    copy, as a created one does. Its change count is the number filled.
 * 4. **Count** what is still wordless, so the screen can say the bank ran out.
 */
export async function fillWordless(d1: D1Database, userId: string): Promise<FillWordsResult> {
  const results = await d1.batch([
    d1
      .prepare(
        `UPDATE vocabulary_word SET puzzle_id = NULL
         WHERE user_id = ?1 AND puzzle_id IN (SELECT p.id FROM puzzle p WHERE ${wordlessPuzzle("p")})`,
      )
      .bind(userId),
    d1
      .prepare(
        `WITH
           puzzles AS (
             SELECT p.id, ROW_NUMBER() OVER (ORDER BY p.created_at, p.id) AS n
             FROM puzzle p WHERE ${wordlessPuzzle("p")}
           ),
           words AS (
             SELECT w.id, ROW_NUMBER() OVER (ORDER BY w.created_at, w.id) AS n
             FROM vocabulary_word w WHERE w.user_id = ?1 AND w.puzzle_id IS NULL
           ),
           pairs AS (
             SELECT words.id AS word_id, puzzles.id AS puzzle_id
             FROM words JOIN puzzles ON puzzles.n = words.n
           )
         UPDATE vocabulary_word
         SET puzzle_id = (SELECT pairs.puzzle_id FROM pairs WHERE pairs.word_id = vocabulary_word.id)
         WHERE id IN (SELECT word_id FROM pairs)`,
      )
      .bind(userId),
    d1
      .prepare(
        `UPDATE puzzle
         SET (vocab_language, vocab_word, vocab_meaning, vocab_example, vocab_synonym, vocab_translation) = (
           SELECT w.language, w.word, w.meaning, w.example, w.synonym,
             CASE WHEN w.language = 'pt' THEN NULL ELSE w.translation END
           FROM vocabulary_word w WHERE w.puzzle_id = puzzle.id
           ORDER BY w.created_at, w.id LIMIT 1
         )
         WHERE ${wordlessPuzzle("puzzle")}
           AND EXISTS (SELECT 1 FROM vocabulary_word w WHERE w.puzzle_id = puzzle.id)`,
      )
      .bind(userId),
    d1.prepare(`SELECT COUNT(*) AS n FROM puzzle p WHERE ${wordlessPuzzle("p")}`).bind(userId),
  ]);
  const remaining = (results[3]?.results?.[0] as { n: number } | undefined)?.n ?? 0;
  return { filled: results[2]?.meta.changes ?? 0, remaining };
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
