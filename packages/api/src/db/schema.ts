import { sql } from "drizzle-orm";
import {
  type AnySQLiteColumn,
  check,
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  unique,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

// one row, effectively; user_id exists so a second person is a migration, not a rewrite.
// passphrase_hash -> auth_key_hash + kdf_salt + kdf_iterations: the KDF runs client-side (architecture.md §0.2).
export const user = sqliteTable("user", {
  id: text("id").primaryKey(),
  authKeyHash: text("auth_key_hash").notNull(),
  kdfSalt: text("kdf_salt").notNull(),
  kdfIterations: integer("kdf_iterations").notNull(),
  timezone: text("timezone").notNull(),
  createdAt: text("created_at").notNull(),
});

// sealed on create. economic columns are write-once (enforced by the album_sealed_frozen trigger).
export const album = sqliteTable(
  "album",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id),
    title: text("title").notNull(),
    description: text("description"),
    coverKey: text("cover_key").notNull(),
    derivedFromAlbumId: text("derived_from_album_id").references((): AnySQLiteColumn => album.id),
    unlockPrice: integer("unlock_price").notNull(),
    randomPrice: integer("random_price").notNull(),
    priceCommon: integer("price_common").notNull(),
    priceRare: integer("price_rare").notNull(),
    priceEpic: integer("price_epic").notNull(),
    priceLegendary: integer("price_legendary").notNull(),
    oddsCommon: integer("odds_common").notNull(),
    oddsRare: integer("odds_rare").notNull(),
    oddsEpic: integer("odds_epic").notNull(),
    oddsLegendary: integer("odds_legendary").notNull(),
    /**
     * Hide what has not been collected yet.
     *
     * With this set, an unowned slot shows `lockedCoverKey` (or a "?") instead
     * of the sticker's own art under a grayscale filter — so the album keeps
     * its surprises. Stored as 0/1: D1 has no boolean.
     */
    hideLocked: integer("hide_locked").notNull().default(0),
    /** One stand-in image for every locked slot, like the back of a card. */
    lockedCoverKey: text("locked_cover_key"),
    unlockedAt: text("unlocked_at"),
    completedAt: text("completed_at"),
    sealedAt: text("sealed_at").notNull(),
    createdAt: text("created_at").notNull(),
    // Soft, and not by preference: `ledger.album_id` is a foreign key and the
    // coins spent inside a deleted album must stay spent, so those rows have to
    // survive. Nulling their columns first is blocked by `ledger_no_update`.
    // Removing the row is therefore impossible without breaking an invariant.
    deletedAt: text("deleted_at"),
    // makes the edition chain readable without recursion (architecture.md §4.5).
    editionNumber: integer("edition_number").notNull().default(1),
  },
  (table) => [
    check(
      "album_odds_sum_100",
      sql`${table.oddsCommon} + ${table.oddsRare} + ${table.oddsEpic} + ${table.oddsLegendary} = 100`,
    ),
  ],
);

// immutable set, fixed at seal (enforced by the sticker_frozen trigger); slot_index is the shuffled print/display order.
export const sticker = sqliteTable(
  "sticker",
  {
    id: text("id").primaryKey(),
    albumId: text("album_id")
      .notNull()
      .references(() => album.id),
    imageKey: text("image_key").notNull(),
    // Optional, author-written, and frozen with the rest of the row by
    // `sticker_frozen` — a sticker's name and note are part of what was sealed.
    title: text("title"),
    description: text("description"),
    tier: text("tier", { enum: ["common", "rare", "epic", "legendary"] }).notNull(),
    slotIndex: integer("slot_index").notNull(),
  },
  (table) => [unique("sticker_album_slot_unique").on(table.albumId, table.slotIndex)],
);

export const epic = sqliteTable("epic", {
  id: text("id").primaryKey(),
  userId: text("user_id")
    .notNull()
    .references(() => user.id),
  title: text("title").notNull(),
  /** Optional, author-written: what this epic is actually for. */
  description: text("description"),
  accent: text("accent").notNull(),
  /** active | next | achieved. Defaulted so existing rows stay where they are. */
  status: text("status").notNull().default("active"),
  /** construction | maintaining | fundamental — sets a new task's default
   *  priority. Defaulted to maintaining (medium), the priority every task
   *  started at before types existed. */
  type: text("type").notNull().default("maintaining"),
  coinGoalAlbumId: text("coin_goal_album_id").references(() => album.id),
  createdAt: text("created_at").notNull(),
});

// the routine/one-off DEFINITION. never stores future occurrences.
export const task = sqliteTable(
  "task",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id),
    epicId: text("epic_id").references(() => epic.id),
    title: text("title").notNull(),
    description: text("description"),
    url: text("url"),
    effortMinutes: integer("effort_minutes").notNull(),
    rewardCoins: integer("reward_coins").notNull(),
    priority: text("priority", { enum: ["low", "medium", "high"] }).notNull(),
    type: text("type", { enum: ["routine", "oneoff"] }).notNull(),
    weekdays: integer("weekdays"),
    startsOn: text("starts_on"),
    endsOn: text("ends_on"),
    dueAt: text("due_at"),
    // The local day this task was pinned to, or null. A DATE rather than a
    // boolean so the pin expires by itself: pinned for today is a statement
    // about today, and tomorrow it should stop being true without anyone
    // having to remember to clear it.
    pinnedOn: text("pinned_on"),
    /** ISO instant when work started, or null. Does not expire; see the shared
     *  read model for why it is not a date. */
    startedAt: text("started_at"),
    /** Parked in the Refine section: written down, not yet ready to work on.
     *  A flag, not a date — unlike a pin, "needs thinking through" does not
     *  expire overnight. Only an undated one-off carries it. */
    refining: integer("refining", { mode: "boolean" }).notNull().default(false),
    /**
     * Refuse to close this task until every step is ticked.
     *
     * A discipline the author sets on themselves, not a validation rule — which
     * is why it lives on the task rather than being inferred. Off by default:
     * a checklist is a reminder for most tasks and a gate for a few, and making
     * every list a gate would turn a helpful note into an obstruction.
     */
    blockUntilSteps: integer("block_until_steps", { mode: "boolean" }).notNull().default(false),
    createdAt: text("created_at").notNull(),
    deletedAt: text("deleted_at"),
  },
  (table) => [index("task_user_type_deleted_idx").on(table.userId, table.type, table.deletedAt)],
);

// materialized lazily, one per completed-or-touched scheduled day (architecture.md §0.3).
export const occurrence = sqliteTable(
  "occurrence",
  {
    id: text("id").primaryKey(),
    taskId: text("task_id")
      .notNull()
      .references(() => task.id),
    scheduledOn: text("scheduled_on").notNull(),
    status: text("status", { enum: ["pending", "done", "missed", "archived"] }).notNull(),
    completedAt: text("completed_at"),
    // frozen at completion, never recomputed (enforced by the occurrence_snapshot_write_once trigger).
    rewardSnapshotCoins: integer("reward_snapshot_coins"),
  },
  (table) => [
    unique("occurrence_task_scheduled_unique").on(table.taskId, table.scheduledOn),
    // The day review lists what was ticked ON a day, whatever run it belonged
    // to — a range over the tick time, not over the scheduled date.
    index("occurrence_completed_idx").on(table.completedAt),
  ],
);

/**
 * When a routine runs, one row per weekday.
 *
 * A child table rather than columns on `task`: seven nullable start/end pairs
 * would be fourteen columns that only ever mean something together, and D1
 * binds 100 parameters per statement.
 *
 * `UNIQUE(task_id, weekday)` is the model's own statement that a routine runs
 * at most once a day — which is what keeps `occurrence`'s (task, date) key, and
 * the ledger hanging off it, able to record a completion at all.
 */
export const routineSlot = sqliteTable(
  "routine_slot",
  {
    id: text("id").primaryKey(),
    taskId: text("task_id")
      .notNull()
      .references(() => task.id),
    /** Bit 0 = Monday, like the mask everything else reads. */
    weekday: integer("weekday").notNull(),
    /** Wall-clock minutes from midnight. Never an instant — see shared/slots.ts. */
    startMin: integer("start_min").notNull(),
    endMin: integer("end_min").notNull(),
  },
  (table) => [unique("routine_slot_task_weekday_unique").on(table.taskId, table.weekday)],
);

/**
 * One step of a task.
 *
 * A child table rather than JSON on the task, for the reason `routine_slot`
 * already gives: a column that holds a list is a column no query can filter,
 * and ticking one step would rewrite the whole array.
 *
 * `done_on` is a **DATE, not a boolean** — the same choice `task.pinned_on`
 * makes. A routine is a new run every day, so a tick has to stop being true
 * tomorrow without anything having to clear it; nothing in this app runs at
 * midnight, and the one feature that assumed otherwise was a reported bug.
 * A one-off has no next day, so for one of those any date means done.
 */
export const subtask = sqliteTable(
  "subtask",
  {
    id: text("id").primaryKey(),
    taskId: text("task_id")
      .notNull()
      .references(() => task.id),
    title: text("title").notNull(),
    /** Author order. Gaps are legal; only the relative order is read. */
    position: integer("position").notNull(),
    doneOn: text("done_on"),
  },
  (table) => [index("subtask_task_idx").on(table.taskId)],
);

/**
 * A jigsaw puzzle: one image, a grid, and pieces bought back one at a time.
 *
 * Sealed at creation like an album, and for the same reason — `puzzle_frozen`
 * blocks every change to what a piece costs, so a price cannot be rewritten
 * after money has changed hands. There is no edit, only delete.
 *
 * `rows`/`cols` rather than a piece count: the count is what the author picks,
 * the grid is what the board lays out, and storing the derived value means the
 * board never has to agree with `gridFor()` at read time.
 */
export const puzzle = sqliteTable(
  "puzzle",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id),
    title: text("title").notNull(),
    description: text("description"),
    /** The one master. Pieces are windows onto it, never images of their own. */
    imageKey: text("image_key").notNull(),
    /**
     * The master's own shape, stored because nothing else knows it.
     *
     * A puzzle keeps the picture it was imported at rather than cropping it
     * square, so the grid follows the image and the board has to lay out a
     * rectangle. Reading it back from the bytes would mean decoding a JPEG on
     * a 10 ms budget, every time.
     */
    /**
     * Defaulted to the old square, and that default is a **backfill**, not a
     * fallback: every puzzle made before this column existed was cropped to
     * 1536×1536, so that is precisely its shape. It also keeps the migration an
     * `ADD COLUMN` — SQLite would otherwise rebuild the table, and a rebuilt
     * table loses `puzzle_frozen` without a word.
     *
     * No CHECK on these for the same reason: SQLite cannot add one in place, so
     * asking for it would force exactly the rebuild this default avoids. The
     * range is enforced where the bytes are, by `isPuzzleSize` at upload.
     */
    imageWidth: integer("image_width").notNull().default(1536),
    imageHeight: integer("image_height").notNull().default(1536),
    unlockPrice: integer("unlock_price").notNull(),
    /** Every piece costs the same; the board shows the price once, on screen. */
    piecePrice: integer("piece_price").notNull(),
    /**
     * One random locked piece, at this price. Defaulted so the column arrives
     * as an `ADD COLUMN` rather than a table rebuild — a rebuild drops
     * `puzzle_frozen` without a word — and 0 is the honest backfill: puzzles
     * made before this had no random pull at all, and the route refuses to sell
     * one until the author sets a price.
     */
    randomPrice: integer("random_price").notNull().default(0),
    rows: integer("rows").notNull(),
    cols: integer("cols").notNull(),
    /**
     * Hide what has not been bought yet, exactly as an album does: set, a
     * locked piece shows nothing rather than its own art in grayscale. Stored
     * as 0/1 — D1 has no boolean.
     */
    hideLocked: integer("hide_locked").notNull().default(0),
    /**
     * A word to learn from the picture, shown once the puzzle is complete.
     *
     * Every field optional — a puzzle made before vocabulary existed has none,
     * and still belongs in the carousel. Nullable or defaulted, so the columns
     * arrive as `ADD COLUMN` and never as the rebuild that drops
     * `puzzle_frozen`. Not frozen: `puzzle_frozen` guards the grid and the
     * image only, and a word is not where a bought piece sits.
     *
     * `en` or `pt`; the translation is Portuguese and exists only for `en`.
     */
    vocabLanguage: text("vocab_language").notNull().default("en"),
    vocabWord: text("vocab_word"),
    vocabMeaning: text("vocab_meaning"),
    vocabExample: text("vocab_example"),
    vocabSynonym: text("vocab_synonym"),
    vocabTranslation: text("vocab_translation"),
    unlockedAt: text("unlocked_at"),
    completedAt: text("completed_at"),
    sealedAt: text("sealed_at").notNull(),
    createdAt: text("created_at").notNull(),
    // Soft, and not by preference: `ledger.puzzle_id` is a foreign key and the
    // coins spent inside a deleted puzzle must stay spent, so the row has to
    // survive. The same constraint that makes album deletion soft.
    deletedAt: text("deleted_at"),
  },
  (table) => [
    check("puzzle_grid_min_1", sql`${table.rows} >= 1 AND ${table.cols} >= 1`),
    check(
      "puzzle_prices_non_negative",
      sql`${table.unlockPrice} >= 0 AND ${table.piecePrice} >= 0`,
    ),
  ],
);

/**
 * Ownership of one piece. **Absence of a row means locked**, exactly the way
 * `holding` works for stickers.
 *
 * Nothing is written at creation: a 144-piece puzzle is 0 rows until the first
 * purchase, and the board derives every locked piece from the grid. Seeding 144
 * rows to represent "not bought yet" would be the same information stored twice.
 */
export const puzzlePiece = sqliteTable(
  "puzzle_piece",
  {
    id: text("id").primaryKey(),
    puzzleId: text("puzzle_id")
      .notNull()
      .references(() => puzzle.id),
    /** Reading order: left to right, top to bottom. See shared/puzzle.ts. */
    pieceIndex: integer("piece_index").notNull(),
    acquiredAt: text("acquired_at").notNull(),
  },
  (table) => [
    // UNIQUE, not an index. Buying a piece twice must be impossible at the
    // database rather than merely unlikely in the route — the second purchase
    // would take the coins and grant nothing new.
    unique("puzzle_piece_unique").on(table.puzzleId, table.pieceIndex),
  ],
);

/**
 * A finished day's grade, as it stood when the day closed.
 *
 * Evidence of whether things are improving, so it is **frozen**: a later edit
 * to a routine — its weekdays, its effort, deleting it — must not rewrite how
 * a past day went. Append-only, enforced by the day_score_no_update and
 * day_score_no_delete triggers.
 *
 * Written lazily, by the momentum report, for every past day in its window
 * that has no row yet; today is never stored, because it has not closed.
 * The counts rather than the score: the score is derived (`dayScore`), and the
 * counts are what the weekly average, the rates and the perfect days read.
 */
export const dayScore = sqliteTable(
  "day_score",
  {
    userId: text("user_id")
      .notNull()
      .references(() => user.id),
    /** The user's civil date. */
    date: text("date").notNull(),
    scheduled: integer("scheduled").notNull(),
    done: integer("done").notNull(),
    scheduledMinutes: integer("scheduled_minutes").notNull(),
    doneMinutes: integer("done_minutes").notNull(),
    frozenAt: text("frozen_at").notNull(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.date] })],
);

/**
 * A week's report, as it stood at Sunday 22:00 the user's time.
 *
 * Frozen for the same reason `day_score` is: it is evidence of how the week
 * went, and a routine edited or deleted afterwards must not rewrite it. The
 * body is the whole `WeekReport` as JSON — written once, read whole, never
 * queried into — with names and epic colours copied in so a rename cannot
 * reach it either. Append-only, enforced by week_report_no_update and
 * week_report_no_delete.
 */
export const weekReport = sqliteTable(
  "week_report",
  {
    userId: text("user_id")
      .notNull()
      .references(() => user.id),
    /** The Monday, in the user's calendar. */
    weekStart: text("week_start").notNull(),
    body: text("body").notNull(),
    generatedAt: text("generated_at").notNull(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.weekStart] })],
);

// the single source of truth for the wallet. append-only (enforced by the ledger_no_update/ledger_no_delete triggers).
export const ledger = sqliteTable(
  "ledger",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id),
    amountCoins: integer("amount_coins").notNull(),
    reason: text("reason", {
      enum: [
        "task_reward",
        "album_unlock",
        "sticker_buy",
        "random_pull",
        "duplicate_sale",
        "puzzle_unlock",
        "piece_unlock",
      ],
    }).notNull(),
    occurrenceId: text("occurrence_id").references(() => occurrence.id),
    albumId: text("album_id").references(() => album.id),
    stickerId: text("sticker_id").references(() => sticker.id),
    // What a puzzle spend points at. The piece itself is deliberately NOT
    // referenced: one unlock buys many pieces and pays once, so a per-piece
    // column could only ever hold one of them.
    puzzleId: text("puzzle_id").references(() => puzzle.id),
    createdAt: text("created_at").notNull(),
  },
  (table) => [index("ledger_user_created_idx").on(table.userId, table.createdAt)],
);

// ownership + duplicates. absence of a row = locked.
export const holding = sqliteTable(
  "holding",
  {
    id: text("id").primaryKey(),
    stickerId: text("sticker_id")
      .notNull()
      .references(() => sticker.id),
    quantity: integer("quantity").notNull().default(1),
    firstAcquiredAt: text("first_acquired_at").notNull(),
  },
  (table) => [
    check("holding_quantity_min_1", sql`${table.quantity} >= 1`),
    // UNIQUE, not a plain index. `ON CONFLICT(sticker_id)` needs a uniqueness
    // constraint to compile at all, and without it a second pull of the same
    // sticker writes a second row instead of incrementing quantity — the
    // duplicate count would then be silently wrong.
    uniqueIndex("holding_sticker_idx").on(table.stickerId),
  ],
);

/**
 * The lines of encouragement that rotate on the home screen.
 *
 * In D1, not localStorage, so the same list shows on every device. Plain
 * mutable rows: a phrase is a preference, not history, so removing one is a
 * hard delete.
 */
export const motivationalPhrase = sqliteTable(
  "motivational_phrase",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id),
    text: text("text").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (table) => [index("motivational_phrase_user_idx").on(table.userId, table.createdAt)],
);

/**
 * The word bank: vocabulary waiting for a picture, and the words already given
 * to one.
 *
 * `puzzle_id` NULL is **available**; set, the word is **linked** to that puzzle
 * and will not be handed out again. The puzzle keeps its own copy of the entry
 * (its `vocab_*` columns) — this row is the inventory, so editing a puzzle's
 * word later changes the puzzle, not the bank.
 *
 * Plain mutable rows: a word is material, not history. Deleting a puzzle
 * returns its word (puzzle_id back to NULL); nothing here is append-only.
 */
export const vocabularyWord = sqliteTable(
  "vocabulary_word",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id),
    language: text("language").notNull(),
    word: text("word").notNull(),
    meaning: text("meaning"),
    example: text("example"),
    synonym: text("synonym"),
    translation: text("translation"),
    puzzleId: text("puzzle_id").references(() => puzzle.id),
    createdAt: text("created_at").notNull(),
  },
  (table) => [
    // "The oldest available word" is the hot query: one index answers it.
    index("vocabulary_word_free_idx").on(table.userId, table.puzzleId, table.createdAt),
  ],
);

/**
 * The week's half-price draw: which locked albums and puzzles are on offer.
 *
 * Stored, not derived, so the draw holds still for the whole week. A hash of
 * (user, week, item) would be stateless but unstable — every album created
 * mid-week would re-rank the set and could knock a deal off the shelf someone
 * was saving for.
 *
 * `slot` is 0..7 and unique per week: two first-reads racing each other both
 * try to fill the same slots, and `INSERT OR IGNORE` keeps exactly one draw.
 * The per-item uniques stop the same album being dealt twice. NULLs are
 * distinct in a SQLite UNIQUE, so the album column does not collide on puzzle
 * rows, nor the other way round.
 *
 * Rows are never updated. An offered item that is unlocked keeps its row, so
 * buying one does not deal a replacement.
 */
export const weeklyOffer = sqliteTable(
  "weekly_offer",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id),
    /** The Monday the week starts on, in the user's timezone. */
    weekStart: text("week_start").notNull(),
    slot: integer("slot").notNull(),
    albumId: text("album_id").references(() => album.id),
    puzzleId: text("puzzle_id").references(() => puzzle.id),
    createdAt: text("created_at").notNull(),
  },
  (table) => [
    uniqueIndex("weekly_offer_slot_uq").on(table.userId, table.weekStart, table.slot),
    uniqueIndex("weekly_offer_album_uq").on(table.userId, table.weekStart, table.albumId),
    uniqueIndex("weekly_offer_puzzle_uq").on(table.userId, table.weekStart, table.puzzleId),
    check("weekly_offer_one_item", sql`(${table.albumId} IS NULL) <> (${table.puzzleId} IS NULL)`),
    check("weekly_offer_slot_range", sql`${table.slot} >= 0 AND ${table.slot} < 8`),
  ],
);

// idempotency middleware storage (architecture.md §4.4).
export const mutation = sqliteTable("mutation", {
  key: text("key").primaryKey(),
  responseJson: text("response_json").notNull(),
  createdAt: text("created_at").notNull(),
});

// auth rate limiter: 10 attempts per 15-minute window per hashed IP (architecture.md §4.4).
export const authAttempt = sqliteTable(
  "auth_attempt",
  {
    ipHash: text("ip_hash").notNull(),
    windowStart: integer("window_start").notNull(),
    count: integer("count").notNull(),
  },
  (table) => [primaryKey({ columns: [table.ipHash, table.windowStart] })],
);
