import { z } from "zod";
import { TIERS, validateOdds } from "./economy.js";
import { isImageKey } from "./image.js";
import { isPiecePreset, MAX_PIECES, MAX_PIECES_PER_UNLOCK } from "./puzzle.js";
import { WEEKDAYS_MASK_ALL } from "./recurrence.js";
import { routineSlotSchema, routineSlotsSchema, slotsAgreeWithMask } from "./slots";
import { MAX_SUBTASKS } from "./subtasks.js";

/**
 * Every task, epic and occurrence payload. One schema, two consumers — the
 * Worker validates requests with it, the browser types its fetches from it.
 *
 * The cross-field rules live here and nowhere else. The database has
 * `weekdays`, `starts_on`, `ends_on` and `due_at` all nullable and enforces no
 * relationship between them, because a routine and a one-off share one table.
 * This file is the only thing that knows a routine must have a mask and must
 * not have a due date.
 */

// ── Primitives ───────────────────────────────────────────────────────────────

/** A civil date, "YYYY-MM-DD". `z.iso.date()` rejects 2025-02-30 for us. */
export const localDateSchema = z.iso.date();

/** A UTC instant, ISO-8601. Times are UTC; the local day comes from the tz. */
export const instantSchema = z.iso.datetime();

export const prioritySchema = z.enum(["low", "medium", "high"]);
export type Priority = z.infer<typeof prioritySchema>;

export const taskTypeSchema = z.enum(["routine", "oneoff"]);
export type TaskType = z.infer<typeof taskTypeSchema>;

export const occurrenceStatusSchema = z.enum(["pending", "done", "missed", "archived"]);
export type OccurrenceStatusValue = z.infer<typeof occurrenceStatusSchema>;

/**
 * An epic's accent is a design token name, never a colour. Storing `#c65cff`
 * would put a literal colour in the database and defeat the token guard the
 * moment a component rendered it. These map to `--color-epic-*` in tokens.css.
 */
/**
 * The palette an epic picks from.
 *
 * Every value here must have a `--color-epic-N` in `tokens.css`, or an epic
 * validates fine and then renders with no colour at all.
 */
export const EPIC_ACCENTS = [
  "epic-1",
  "epic-2",
  "epic-3",
  "epic-4",
  "epic-5",
  "epic-6",
  "epic-7",
  "epic-8",
  "epic-9",
  "epic-10",
  "epic-11",
  "epic-12",
  "epic-13",
  "epic-14",
  "epic-15",
] as const;

export const epicAccentSchema = z.enum(EPIC_ACCENTS);
export type EpicAccent = z.infer<typeof epicAccentSchema>;

/**
 * Which of the three lists an epic sits in.
 *
 * Stored, not derived: "next" is a decision about what to pick up, and
 * "achieved" is a decision that something is finished — neither follows from
 * the one-off ratio. An epic at 100% may still be running, and an epic at 40%
 * may be as done as it is ever going to be.
 *
 * `active` is the default so every epic that already exists stays exactly where
 * it was.
 */
export const EPIC_STATUSES = ["active", "next", "achieved"] as const;
export const epicStatusSchema = z.enum(EPIC_STATUSES);
export type EpicStatus = z.infer<typeof epicStatusSchema>;

/**
 * What kind of work an epic is, which says how much of the week it should get.
 *
 * - **Construction** — something being built: active, dynamic, the work that
 *   moves things forward. Its tasks start at **high** priority.
 * - **Maintaining** — something kept running in the routine, without the
 *   strategy or effort building takes. Its tasks start at **medium**.
 * - **Fundamental** — the base everything else stands on, at the bottom of the
 *   priority order. Its tasks start at **low**.
 *
 * Only a **default**: a new task in the epic starts at that priority, and the
 * user can change it like any other. Existing epics are `maintaining`, whose
 * medium is the priority every new task started at before types existed — so
 * adding the column changed nothing until someone chose otherwise.
 */
export const EPIC_TYPES = ["construction", "maintaining", "fundamental"] as const;
export const epicTypeSchema = z.enum(EPIC_TYPES);
export type EpicType = z.infer<typeof epicTypeSchema>;

/** How an epic's type is shown beside its name: one letter. */
export const EPIC_TYPE_INITIAL: Record<EpicType, string> = {
  construction: "C",
  maintaining: "M",
  fundamental: "F",
};

export const EPIC_TYPE_LABEL: Record<EpicType, string> = {
  construction: "Construction",
  maintaining: "Maintaining",
  fundamental: "Fundamental",
};

/** The priority a new task starts at: its epic's, or medium with no epic. */
export function defaultPriorityFor(type: EpicType | null | undefined): Priority {
  if (type === "construction") return "high";
  if (type === "fundamental") return "low";
  return "medium";
}

/** 7-bit weekday mask, bit 0 = Monday. A routine with no days is not a routine. */
export const weekdayMaskSchema = z.int().min(1).max(WEEKDAYS_MASK_ALL);

/** Effort is minutes; reward is coins. Both integers — no floats in the economy. */
export const effortMinutesSchema = z
  .int()
  .positive()
  .max(24 * 60);
export const rewardCoinsSchema = z.int().min(0);

/** Quick-add captures a one-off with no form, so it needs a default effort. */
export const DEFAULT_EFFORT_MINUTES = 30;

const titleSchema = z.string().trim().min(1).max(200);
/** A step's title. Shorter than a task's: it is one line in a checklist. */
const subtaskTitleSchema = z.string().trim().min(1).max(200);
const idSchema = z.string().min(1);

// ── Task ─────────────────────────────────────────────────────────────────────

/**
 * A task's notes, uncapped.
 *
 * Every other description in the app is a caption on a thing you look at — an
 * album's blurb, a sticker's flavour text — and 2000 characters is generous for
 * those. A task's description is the **working notes**: the steps, the context,
 * the thing you will have forgotten by the time you come back to it. A cap
 * there is a wall you hit mid-sentence, and the one place it was ever going to
 * be hit is the one place it should not have been.
 *
 * There is no storage reason for a limit either — the column is SQLite `TEXT`,
 * with no length constraint and no CHECK. The cap was only ever the schema's
 * own idea.
 */
const taskDescriptionSchema = z.string().nullish();

/**
 * One step of a task, as the API returns it.
 *
 * `doneOn` is a **date**, like `task.pinnedOn` — see `shared/subtasks.ts` for
 * why "done" has to be a statement about a day rather than a boolean.
 */
export const subtaskSchema = z.strictObject({
  id: idSchema,
  title: subtaskTitleSchema,
  position: z.int().nonnegative(),
  doneOn: localDateSchema.nullable(),
});

/**
 * A step on the way in: a bare title for a new step, or `{ id, title }` for one
 * that already exists.
 *
 * The id is how an edit keeps a step's tick. Replacing the list used to throw
 * every tick away, because titles alone cannot say which typed row is which
 * stored step — and guessing from the text would hand a tick to the wrong step
 * the moment two share a title. With the id, a renamed or moved step keeps its
 * tick, a new one starts unticked, and a removed one is gone. An id the task
 * does not own is read as a new step, never as permission to touch another.
 *
 * Position is still the array index — the author orders them by typing them in
 * that order. `doneOn` is never accepted here: a step is ticked through its own
 * endpoint, on the server's idea of today.
 */
export const subtaskInputItemSchema = z.union([
  subtaskTitleSchema,
  z.strictObject({ id: idSchema, title: subtaskTitleSchema }),
]);
export type SubtaskInput = z.input<typeof subtaskInputItemSchema>;
export const subtaskInputSchema = z.array(subtaskInputItemSchema).max(MAX_SUBTASKS);

/**
 * Ticking one.
 *
 * `on` is the day being ticked **for**, and only a routine's past day uses it:
 * a missed run is closed against that day's steps. Omitted, it is the server's
 * today from `user.timezone` — and a date given is checked against the same
 * rules as closing that day, never simply believed.
 */
export const toggleSubtaskSchema = z.strictObject({
  done: z.boolean(),
  on: localDateSchema.optional(),
});
export type ToggleSubtask = z.infer<typeof toggleSubtaskSchema>;

const taskCommonFields = {
  title: titleSchema,
  description: taskDescriptionSchema,
  url: z.url().nullish(),
  epicId: idSchema.nullish(),
  effortMinutes: effortMinutesSchema,
  /** Omit to inherit the effort, per prd/02-tasks.md. */
  rewardCoins: rewardCoinsSchema.optional(),
  priority: prioritySchema.default("medium"),
  /** Absent means none. An empty array on an edit means "remove them all". */
  subtasks: subtaskInputSchema.optional(),
  blockUntilSteps: z.boolean().optional(),
};

const createRoutineSchema = z
  .strictObject({
    ...taskCommonFields,
    type: z.literal("routine"),
    weekdays: weekdayMaskSchema,
    startsOn: localDateSchema.nullish(),
    endsOn: localDateSchema.nullish(),
    /** When it runs, on the days the mask already includes. Absent is legal:
     *  every routine that existed before the agenda has none. */
    slots: routineSlotsSchema.optional(),
  })
  .refine((t) => !(t.startsOn && t.endsOn) || t.startsOn <= t.endsOn, {
    message: "endsOn must not be before startsOn",
    path: ["endsOn"],
  })
  .refine((t) => slotsAgreeWithMask(t.slots ?? [], t.weekdays), {
    message: "a slot must fall on a day the routine runs",
    path: ["slots"],
  });

const createOneOffSchema = z.strictObject({
  ...taskCommonFields,
  type: z.literal("oneoff"),
  /** Null or absent means undated: General only, and it never archives. */
  dueAt: instantSchema.nullish(),
  /** Capture it and do it today, without a second round trip. */
  pinnedOn: localDateSchema.nullish(),
  /** Capture it already started — straight into In progress. See
   *  `taskSchema.startedAt`. */
  startedAt: instantSchema.nullish(),
  /** Capture it straight into Refine. See `taskSchema.refining`. */
  refining: z.boolean().optional(),
});

/**
 * A routine must carry a mask and must not carry a due date; a one-off is the
 * reverse. Modelled as a discriminated union so the error names the right field
 * instead of "invalid task".
 *
 * The transform is the reward default: input may omit `rewardCoins`, output
 * always has one. Lexical dates make `startsOn <= endsOn` a string compare.
 */
export const createTaskSchema = z
  .discriminatedUnion("type", [createRoutineSchema, createOneOffSchema])
  .transform((task) => ({
    ...task,
    rewardCoins: task.rewardCoins ?? task.effortMinutes,
  }));
export type CreateTaskInput = z.input<typeof createTaskSchema>;
export type CreateTask = z.output<typeof createTaskSchema>;

/**
 * Edits are partial, but the type is fixed at creation (prd/02-tasks.md
 * §Scheduling: "the choice is made at creation"), so `type` is not editable.
 */
export const updateTaskSchema = z
  .strictObject({
    title: titleSchema,
    description: taskDescriptionSchema,
    url: z.url().nullish(),
    epicId: idSchema.nullish(),
    effortMinutes: effortMinutesSchema,
    rewardCoins: rewardCoinsSchema,
    priority: prioritySchema,
    subtasks: subtaskInputSchema,
    blockUntilSteps: z.boolean(),
    weekdays: weekdayMaskSchema,
    startsOn: localDateSchema.nullish(),
    endsOn: localDateSchema.nullish(),
    dueAt: instantSchema.nullish(),
    /** Set to today to pin, null to unpin. */
    pinnedOn: localDateSchema.nullish(),
    /** Set to start the task, null to stop. See `taskSchema.startedAt`. */
    startedAt: instantSchema.nullish(),
    /** True to park it in Refine, false to take it out. Undated one-offs only. */
    refining: z.boolean(),
    /** Replaces the whole set, so an empty array clears it. Partial editing of
     *  one weekday would need a second endpoint to say which one. */
    slots: routineSlotsSchema,
  })
  .partial()
  .refine((t) => Object.keys(t).length > 0, { message: "no fields to update" })
  .refine((t) => !(t.startsOn && t.endsOn) || t.startsOn <= t.endsOn, {
    message: "endsOn must not be before startsOn",
    path: ["endsOn"],
  });
export type UpdateTask = z.infer<typeof updateTaskSchema>;

/** One field, no form. Creates an undated one-off at the default effort. */
export const quickAddTaskSchema = z.strictObject({ title: titleSchema });
export type QuickAddTask = z.infer<typeof quickAddTaskSchema>;

/** Multi-select duplicate and delete. */
export const bulkTaskIdsSchema = z.strictObject({ ids: z.array(idSchema).min(1).max(200) });
export type BulkTaskIds = z.infer<typeof bulkTaskIdsSchema>;

/** The read model. `deletedAt` is soft delete: a deleted routine stops
 *  generating, but its past occurrences and their coins survive. */
export const taskSchema = z.object({
  id: idSchema,
  epicId: idSchema.nullable(),
  title: z.string(),
  description: z.string().nullable(),
  url: z.string().nullable(),
  effortMinutes: effortMinutesSchema,
  rewardCoins: rewardCoinsSchema,
  priority: prioritySchema,
  type: taskTypeSchema,
  weekdays: z.int().nullable(),
  startsOn: localDateSchema.nullable(),
  endsOn: localDateSchema.nullable(),
  dueAt: instantSchema.nullable(),
  /**
   * The local day this task is pinned to, or null.
   *
   * A date, not a boolean, so the pin expires on its own — "do this today" is a
   * claim about today, and a boolean would still be true next week with no way
   * to tell a deliberate pin from a forgotten one.
   */
  pinnedOn: localDateSchema.nullable(),
  /**
   * When work on this task started, or null.
   *
   * **An instant, not a date.** Kept as the instant rather than a boolean so
   * "since when" is answerable without a second column.
   *
   * Whether it still *counts* is derived, not stored — `startedToday` in the
   * web read model. A one-off stays started across midnight, because putting a
   * half-finished job back in the general pile every morning is the thing a
   * person marks it started to avoid. A **routine** is a new run every day, so
   * it comes back to For today; a stored flag that outlived its day was a
   * reported bug (`W8-09`), because nothing in this app runs at midnight to
   * clear one.
   */
  startedAt: instantSchema.nullable(),
  /**
   * Parked in the Refine section: captured, but not ready to work on yet.
   *
   * A boolean, not a date like `pinnedOn` — needing more thought is not a claim
   * about a day, so it does not expire. Only an **undated one-off** carries it,
   * the same set the other hand-picked sections apply to. Started and pinned
   * outrank it on Home; stopping or unpinning sends the task back here.
   */
  refining: z.boolean(),
  /** When this routine runs. Empty for a one-off, and for every routine that
   *  predates the agenda. */
  slots: z.array(routineSlotSchema),
  /** The steps inside it, in the author's order. Empty is the normal case. */
  subtasks: z.array(subtaskSchema),
  /**
   * Whether closing this task waits for its steps.
   *
   * Meaningless without steps, and deliberately not enforced to be: a task can
   * carry the intention while its list is still being written, and clearing the
   * list should not silently clear the intention with it.
   */
  blockUntilSteps: z.boolean(),
  createdAt: instantSchema,
  deletedAt: instantSchema.nullable(),
  /**
   * The latest day this task was closed, or null if never.
   *
   * The Backlog shows undated one-offs, and the only evidence one is finished
   * is a done occurrence — which the client sees through a bounded window. Without
   * this field a task completed outside that window silently reappears forever.
   */
  lastCompletedOn: localDateSchema.nullable(),
});
export type Task = z.infer<typeof taskSchema>;

// ── Occurrence ───────────────────────────────────────────────────────────────

/**
 * An occurrence is addressed by (taskId, scheduledOn), never by id.
 *
 * This follows directly from lazy materialisation: the row usually does not
 * exist when the client wants to tick it, so there is no id to send. The
 * `occurrence_task_scheduled_unique` index is the real key.
 */
export const occurrenceRefSchema = z.strictObject({
  taskId: idSchema,
  scheduledOn: localDateSchema,
});
export type OccurrenceRef = z.infer<typeof occurrenceRefSchema>;

export const completeOccurrenceSchema = occurrenceRefSchema;
export type CompleteOccurrence = z.infer<typeof completeOccurrenceSchema>;

/** GET /api/occurrences?from&to — a window, never the whole future. */
export const occurrenceWindowQuerySchema = z
  .strictObject({ from: localDateSchema, to: localDateSchema })
  .refine((q) => q.from <= q.to, { message: "to must not be before from", path: ["to"] });
export type OccurrenceWindowQuery = z.infer<typeof occurrenceWindowQuerySchema>;

/**
 * The read model. `status` is derived at read time (architecture.md §0.3) and
 * `rewardSnapshotCoins` is frozen at completion — it is the coins this
 * occurrence actually paid, not what the task is worth today.
 */
export const occurrenceSchema = z.object({
  taskId: idSchema,
  scheduledOn: localDateSchema,
  status: occurrenceStatusSchema,
  completedAt: instantSchema.nullable(),
  rewardSnapshotCoins: rewardCoinsSchema.nullable(),
});
export type Occurrence = z.infer<typeof occurrenceSchema>;

// ── Epic ─────────────────────────────────────────────────────────────────────

export const createEpicSchema = z.strictObject({
  title: titleSchema,
  /** Optional, author-written. Empty means "none", not an empty description. */
  description: z.string().max(2000).nullish(),
  accent: epicAccentSchema.default("epic-1"),
  status: epicStatusSchema.default("active"),
  type: epicTypeSchema.default("maintaining"),
  /** "Finish this epic to afford the Travel album" — informational only. */
  coinGoalAlbumId: idSchema.nullish(),
});
export type CreateEpicInput = z.input<typeof createEpicSchema>;
export type CreateEpic = z.output<typeof createEpicSchema>;

export const updateEpicSchema = z
  .strictObject({
    title: titleSchema,
    description: z.string().max(2000).nullish(),
    accent: epicAccentSchema,
    status: epicStatusSchema,
    type: epicTypeSchema,
    coinGoalAlbumId: idSchema.nullish(),
  })
  .partial()
  .refine((e) => Object.keys(e).length > 0, { message: "no fields to update" });
export type UpdateEpic = z.infer<typeof updateEpicSchema>;

/** Deleting an epic asks what happens to its tasks. There is no default —
 *  the user must choose, because one option destroys work. */
export const deleteEpicSchema = z.strictObject({ mode: z.enum(["cascade", "unlink"]) });
export type DeleteEpic = z.infer<typeof deleteEpicSchema>;

/** The read model. The progress ratio counts one-offs only — routines never
 *  "finish", so including them would peg every epic below 100% forever. */
export const epicSchema = z.object({
  id: idSchema,
  title: z.string(),
  description: z.string().nullable(),
  accent: epicAccentSchema,
  status: epicStatusSchema,
  type: epicTypeSchema,
  coinGoalAlbumId: idSchema.nullable(),
  createdAt: instantSchema,
  oneOffTotal: z.int().min(0),
  oneOffDone: z.int().min(0),
});
export type Epic = z.infer<typeof epicSchema>;

/**
 * The signed-in user's own settings.
 *
 * `timezone` is the one that matters everywhere: the local day is resolved from
 * it on the server, so the client has to resolve it the same way or the two
 * disagree about what "today" is — which is a 400 on every completion for the
 * hours they disagree for.
 */
export const meSchema = z.object({
  userId: idSchema,
  timezone: z.string().min(1),
});
export type Me = z.infer<typeof meSchema>;

/** IANA name, validated by asking the runtime rather than by pattern. */
export const updateMeSchema = z.strictObject({
  timezone: z.string().min(1).max(64),
});
export type UpdateMe = z.infer<typeof updateMeSchema>;

/** Does this runtime know the zone? A typo here silently moves every day
 *  boundary, so it is worth refusing at the door. */
export function isKnownTimeZone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

// ── Motivational phrase ──────────────────────────────────────────────────────

/** Longest phrase accepted: a few lines on a phone, not a paragraph. */
export const PHRASE_MAX_LENGTH = 280;

export const createPhraseSchema = z.strictObject({
  text: z.string().trim().min(1).max(PHRASE_MAX_LENGTH),
});
export type CreatePhrase = z.infer<typeof createPhraseSchema>;

export const phraseSchema = z.object({
  id: idSchema,
  text: z.string(),
  createdAt: instantSchema,
});
export type Phrase = z.infer<typeof phraseSchema>;

// ── Album ────────────────────────────────────────────────────────────────────

export const tierSchema = z.enum(TIERS);

/** Prices are integer coins, and a tier may legitimately be free. */
const tierPriceSchema = z.int().min(0).max(1_000_000);
const oddsValueSchema = z.int().min(0).max(100);

const perTier = <T extends z.ZodTypeAny>(value: T) =>
  z.strictObject({
    common: value,
    rare: value,
    epic: value,
    legendary: value,
  });

export const tierPricesSchema = perTier(tierPriceSchema);
export const tierOddsSchema = perTier(oddsValueSchema);

/** A stored image, addressed by the hash of its own bytes (`img/<sha256>.jpg`). */
export const imageKeySchema = z.string().refine(isImageKey, "not an image key");

/** An album's grid is capped so one seal stays inside a single D1 batch. */
export const ALBUM_MAX_STICKERS = 200;

export const createStickerSchema = z.strictObject({
  imageKey: imageKeySchema,
  tier: tierSchema,
  /** Optional, author-written. Frozen with the row at seal, like the tier. */
  title: z.string().max(120).nullish(),
  description: z.string().max(2000).nullish(),
});
export type CreateSticker = z.infer<typeof createStickerSchema>;

/**
 * Creating an album is also sealing it (§Sealing 11), so every economic number
 * and the whole sticker set arrive in one request. There is no draft on the
 * server: `sticker_frozen` blocks all updates to sticker rows, so a two-step
 * flow could never add the second half of the set.
 */
export const createAlbumSchema = z
  .strictObject({
    title: titleSchema,
    description: z.string().max(2000).nullish(),
    coverKey: imageKeySchema,
    unlockPrice: tierPriceSchema,
    /**
     * At least 1. At zero, `duplicateRefund` returns nothing and A-01's
     * guarantee that a duplicate is always a net loss becomes vacuous — the
     * pull would be free, so there would be nothing to lose.
     */
    randomPrice: z.int().min(1).max(1_000_000),
    prices: tierPricesSchema,
    odds: tierOddsSchema,
    stickers: z.array(createStickerSchema).min(1).max(ALBUM_MAX_STICKERS),
    /** Set when this album is a new edition of an existing one (§Creating from existing). */
    derivedFromAlbumId: idSchema.nullish(),
    /** Hide slots that have not been collected yet. */
    hideLocked: z.boolean().default(false),
    /** One stand-in image for every locked slot. Only meaningful with `hideLocked`. */
    lockedCoverKey: imageKeySchema.nullish(),
  })
  .superRefine((value, ctx) => {
    // One rule, three consumers: the wizard, this route, and the DB CHECK that
    // enforces the sum. Monotonicity and the integer range live only here.
    const problem = validateOdds(value.odds);
    if (problem) {
      ctx.addIssue({ code: "custom", path: ["odds"], message: problem });
    }

    // A cover for locked slots means nothing when nothing is hidden. Refusing
    // it here keeps the two fields from disagreeing in the database, where the
    // album is immutable and the disagreement would be permanent.
    if (value.lockedCoverKey && !value.hideLocked) {
      ctx.addIssue({
        code: "custom",
        path: ["lockedCoverKey"],
        message: "a locked cover needs hideLocked",
      });
    }
  });
export type CreateAlbumInput = z.input<typeof createAlbumSchema>;
export type CreateAlbum = z.output<typeof createAlbumSchema>;

/* ── Jigsaw puzzles ────────────────────────────────────────────────────────
 * A second thing to spend coins on. One image, cut into a grid, bought back a
 * piece at a time. The rules that are not shapes — the presets, the grid, where
 * a piece sits — live in `puzzle.ts`; these are the wire formats.
 */

/**
 * A word the picture teaches, revealed when the puzzle is complete.
 *
 * Every text field optional: a puzzle can carry a word, a full entry, or
 * nothing — and one with nothing still belongs in the carousel. Empty strings
 * are read as absent, so a cleared box clears the field rather than storing "".
 * Both languages take the same fields; the **translation is Portuguese and
 * exists only for an English word** — the Worker drops it for `pt`.
 */
export const VOCAB_LANGUAGES = ["en", "pt"] as const;
export type VocabLanguage = (typeof VOCAB_LANGUAGES)[number];

const vocabText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => (v ? v : null));

export const vocabularySchema = z.strictObject({
  language: z.enum(VOCAB_LANGUAGES).default("en"),
  word: vocabText(100),
  meaning: vocabText(500),
  example: vocabText(500),
  synonym: vocabText(100),
  translation: vocabText(100),
});
export type VocabularyInput = z.input<typeof vocabularySchema>;
export type Vocabulary = z.output<typeof vocabularySchema>;

/** The read model's vocabulary: always present, absent fields null. */
export const puzzleVocabularySchema = z.object({
  language: z.enum(VOCAB_LANGUAGES),
  word: z.string().nullable(),
  meaning: z.string().nullable(),
  example: z.string().nullable(),
  synonym: z.string().nullable(),
  translation: z.string().nullable(),
});
export type PuzzleVocabulary = z.infer<typeof puzzleVocabularySchema>;

/** No entry: what a puzzle without vocabulary reads as. */
export const EMPTY_VOCABULARY: PuzzleVocabulary = {
  language: "en",
  word: null,
  meaning: null,
  example: null,
  synonym: null,
  translation: null,
};

/** True when nothing has been written — the card renders nothing for it. */
export function isVocabularyEmpty(v: PuzzleVocabulary | Vocabulary): boolean {
  const translation = v.language === "en" ? v.translation : null;
  return !v.word && !v.meaning && !v.example && !v.synonym && !translation;
}

export const createPuzzleSchema = z
  .strictObject({
    title: titleSchema,
    description: z.string().max(2000).nullish(),
    /** The single master. Pieces are windows onto it. */
    imageKey: imageKeySchema,
    /**
     * The master's own shape. Sent by the client, which is the only party that
     * has decoded the picture — the Worker never decodes an image (10 ms).
     */
    imageWidth: z.int().min(1).max(4096),
    imageHeight: z.int().min(1).max(4096),
    unlockPrice: z.int().min(0).max(1_000_000),
    /** Every piece costs this. Shown once on the board, never on a piece. */
    piecePrice: z.int().min(0).max(1_000_000),
    /**
     * One random locked piece, at this price.
     *
     * **At least 1**, like an album's `randomPrice` and for the same reason: a
     * free gamble is not a gamble. Optional, because a puzzle whose author does
     * not want one simply has none — and the route will not sell what has no
     * price.
     */
    randomPrice: z.int().min(1).max(1_000_000).nullish(),
    /**
     * A preset, not a free number: a count is not a grid, and only some factor
     * pairs of a given count make a puzzle. `gridFor` turns this into rows and
     * cols, and the route stores those.
     */
    pieces: z.int().refine(isPiecePreset, "not one of the piece counts on offer"),
    /** Locked pieces show nothing at all rather than grayscale art. */
    hideLocked: z.boolean().default(false),
    /**
     * A word from the bank, claimed by this puzzle. The server copies the
     * entry onto the puzzle; `vocabulary` is ignored when this is set.
     */
    vocabularyWordId: idSchema.optional(),
    /**
     * A word typed by hand — accepted only when the bank has no free word.
     * Editable afterwards: the word is not part of the seal.
     */
    vocabulary: vocabularySchema.optional(),
  })
  /**
   * **Every new puzzle carries a word**: from the bank, or typed by hand when
   * the bank is empty. Puzzles made before this rule keep whatever they had.
   */
  .refine((input) => input.vocabularyWordId !== undefined || Boolean(input.vocabulary?.word), {
    message: "a puzzle needs a word: pick one from the bank or type one",
    path: ["vocabulary"],
  })
  .describe("A puzzle is sealed on create; the grid and the image are fixed from then on.");

export type CreatePuzzleInput = z.input<typeof createPuzzleSchema>;
export type CreatePuzzle = z.output<typeof createPuzzleSchema>;

/**
 * What a puzzle lets you change afterwards.
 *
 * **The words and the prices, never the picture.** `rows`, `cols`, the image
 * and `hideLocked` are absent on purpose and the `puzzle_frozen` trigger still
 * refuses them: every owned `puzzle_piece` is an index into that grid, so
 * re-cutting a board that already has pieces would move the ones already
 * bought. A price is a number on a button; the grid is where the pieces are.
 *
 * Every field optional — a partial patch, so renaming a puzzle does not have to
 * restate its economics. `strictObject`, so a client sending `rows` is told no
 * rather than having it quietly dropped.
 *
 * The prices left the frozen set deliberately (migration 0018). Worth knowing
 * what that costs: `puzzleSpend` derives what a puzzle has cost from the
 * CURRENT prices rather than from the ledger, so re-pricing one that is part
 * built changes what it says was already spent. The ledger keeps the truth.
 */
export const updatePuzzleSchema = z
  .strictObject({
    title: titleSchema.optional(),
    description: z.string().max(2000).nullish(),
    unlockPrice: z.int().min(0).max(1_000_000).optional(),
    piecePrice: z.int().min(0).max(1_000_000).optional(),
    /** 0 withdraws the offer; the route will not sell what has no price. */
    randomPrice: z.int().min(0).max(1_000_000).optional(),
    /**
     * The whole entry, replaced as one — not merged field by field. The form
     * always holds all of it, and a merge would leave a translation behind
     * when a word changes language.
     */
    vocabulary: vocabularySchema.optional(),
  })
  .describe(
    "Title, description, the three prices and the vocabulary. The grid and image are not editable.",
  );

export type UpdatePuzzleInput = z.input<typeof updatePuzzleSchema>;
export type UpdatePuzzle = z.output<typeof updatePuzzleSchema>;

export const puzzleSchema = z.object({
  id: idSchema,
  title: z.string(),
  description: z.string().nullable(),
  imageKey: z.string(),
  imageWidth: z.int().min(1),
  imageHeight: z.int().min(1),
  unlockPrice: z.int().min(0),
  piecePrice: z.int().min(0),
  /** 0 means the author did not offer one. */
  randomPrice: z.int().min(0),
  rows: z.int().min(1),
  cols: z.int().min(1),
  hideLocked: z.boolean(),
  vocabulary: puzzleVocabularySchema,
  /** Null until bought. No piece can be bought inside a locked puzzle. */
  unlockedAt: instantSchema.nullable(),
  /** Set once, when the last piece lands. Until then the cover stays grey. */
  completedAt: instantSchema.nullable(),
  sealedAt: instantSchema,
  createdAt: instantSchema,
  /** How many pieces are owned — the board needs the count, the list needs it
   *  for progress, and neither wants every index. */
  ownedCount: z.int().min(0),
});
export type Puzzle = z.infer<typeof puzzleSchema>;

/** The board's read model: the puzzle plus exactly which pieces are owned. */
export const puzzleDetailSchema = puzzleSchema.extend({
  /** Reading-order indexes. Absence is locked — there is no row for a piece
   *  that has not been bought. */
  ownedPieces: z.array(z.int().min(0)),
});
export type PuzzleDetail = z.infer<typeof puzzleDetailSchema>;

/**
 * Buying pieces: the indexes, in one request, paid for as one sum.
 *
 * Capped at `MAX_PIECES_PER_UNLOCK` because the whole purchase is one
 * `db.batch` — one spend plus one insert per piece — and that batch is the only
 * all-or-nothing D1 offers.
 */
/** What a puzzle purchase gives back: the new balance, and what it bought. */
export const puzzlePurchaseSchema = z.object({
  balance: z.int(),
  spentCoins: z.int().min(0),
  puzzleId: idSchema,
  /** The indexes actually granted — never the ones already owned. */
  pieces: z.array(z.int().min(0)),
  /** True on the purchase that filled the last hole, and only that one. */
  completed: z.boolean(),
});
export type PuzzlePurchase = z.infer<typeof puzzlePurchaseSchema>;

export const unlockPiecesSchema = z.strictObject({
  pieces: z
    .array(
      z
        .int()
        .min(0)
        .max(MAX_PIECES - 1),
    )
    .min(1)
    .max(MAX_PIECES_PER_UNLOCK)
    .refine((list) => new Set(list).size === list.length, "the same piece twice"),
});
export type UnlockPiecesInput = z.infer<typeof unlockPiecesSchema>;

export const stickerSchema = z.object({
  id: idSchema,
  albumId: idSchema,
  imageKey: z.string(),
  title: z.string().nullable(),
  description: z.string().nullable(),
  tier: tierSchema,
  slotIndex: z.int().min(0),
});
export type Sticker = z.infer<typeof stickerSchema>;

export const albumSchema = z.object({
  id: idSchema,
  title: z.string(),
  description: z.string().nullable(),
  coverKey: z.string(),
  derivedFromAlbumId: idSchema.nullable(),
  unlockPrice: z.int().min(0),
  randomPrice: z.int().min(0),
  prices: tierPricesSchema,
  odds: tierOddsSchema,
  /** Slots not yet collected show a stand-in rather than grayscale art. */
  hideLocked: z.boolean(),
  lockedCoverKey: z.string().nullable(),
  /** Null until bought. A new album always arrives locked (§Creating from existing 4). */
  unlockedAt: instantSchema.nullable(),
  /** Set exactly once, on first hit of 100% (A-05). */
  completedAt: instantSchema.nullable(),
  sealedAt: instantSchema,
  createdAt: instantSchema,
  editionNumber: z.int().min(1),
});
export type Album = z.infer<typeof albumSchema>;

export const sealedAlbumSchema = z.object({
  album: albumSchema,
  stickers: z.array(stickerSchema),
});
export type SealedAlbum = z.infer<typeof sealedAlbumSchema>;

/** What a purchase returns: the new balance, and what it bought. */
export const purchaseResultSchema = z.object({
  balance: z.int(),
  spentCoins: z.int().min(0),
  albumId: idSchema,
  stickerId: idSchema.nullable(),
  /** Copies held after the purchase; null when nothing was acquired. */
  quantity: z.int().min(1).nullable(),
});
export type PurchaseResult = z.infer<typeof purchaseResultSchema>;

/** What a random pull returned, and what it cost. */
export const pullResultSchema = z.object({
  balance: z.int(),
  spentCoins: z.int().min(0),
  albumId: idSchema,
  stickerId: idSchema,
  tier: tierSchema,
  /** Copies held after the pull. Greater than 1 means the roll returned a dupe. */
  quantity: z.int().min(1),
  duplicate: z.boolean(),
  /** What this copy would sell for, so a duplicate ends in a choice, not a dead end. */
  refundIfSold: z.int().min(0),
});
export type PullResult = z.infer<typeof pullResultSchema>;

export const saleResultSchema = z.object({
  balance: z.int(),
  refundedCoins: z.int().min(0),
  stickerId: idSchema,
  /** Copies still held after the sale. Never below 1 — the last copy is not for sale. */
  quantity: z.int().min(1),
});
export type SaleResult = z.infer<typeof saleResultSchema>;

export const albumStatusSchema = z.enum(["locked", "in_progress", "completed"]);

/**
 * An album in the listing. `owned`, `total`, `percent` and `status` are all
 * computed from the holdings on every read — none of them is a column.
 */
export const albumSummarySchema = albumSchema.extend({
  owned: z.int().min(0),
  total: z.int().min(0),
  percent: z.int().min(0).max(100),
  status: albumStatusSchema,
  remaining: z.int().min(0),
  /** Within one or two slots of done — the nudge worth surfacing (§Enhancements). */
  almostThere: z.boolean(),
  /** Locked, and the current balance covers the unlock price. */
  affordable: z.boolean(),
});
export type AlbumSummary = z.infer<typeof albumSummarySchema>;

/** A sticker plus how many copies are held. Zero means the slot is still empty. */
export const ownedStickerSchema = stickerSchema.extend({ quantity: z.int().min(0) });
export type OwnedSticker = z.infer<typeof ownedStickerSchema>;

/**
 * One album with its whole grid. Unowned slots are **present with quantity 0**,
 * never omitted — the grid has to render a locked slot's rarity frame before
 * the sticker is owned (`prd/05-stickers.md` §Rarity 3).
 */
export const albumDetailSchema = z.object({
  album: albumSummarySchema,
  stickers: z.array(ownedStickerSchema),
});
export type AlbumDetail = z.infer<typeof albumDetailSchema>;

export const ALBUM_SORTS = ["status", "title", "progress", "created"] as const;

export const albumQuerySchema = z.strictObject({
  status: albumStatusSchema.optional(),
  sort: z.enum(ALBUM_SORTS).default("status"),
});
export type AlbumQuery = z.infer<typeof albumQuerySchema>;

// ── Backup ───────────────────────────────────────────────────────────────────

export const BACKUP_VERSION = 1;

/**
 * Everything the app knows, in one object.
 *
 * Three things are deliberately **absent**, and their absence is the design:
 *
 * - `auth_key_hash`, `kdf_salt`, `kdf_iterations`. A file carrying those is a
 *   credential file, and the spec's own recovery story is that *a lost
 *   passphrase is recovered by restoring the export* — restoring the old hash
 *   would defeat the one thing the backup exists for.
 * - `mutation`. Idempotency keys are about requests in flight; replaying old
 *   ones after a restore makes the next retry of any mutation return a stale
 *   response from a previous life.
 * - `auth_attempt`. Rate-limit state, meaningless once restored elsewhere.
 *
 * Rows keep their own ids so references between them survive; `user_id` is
 * rewritten on restore, which is what makes a backup portable between
 * deployments.
 */
export const backupManifestSchema = z.object({
  version: z.literal(BACKUP_VERSION),
  exportedAt: instantSchema,
  user: z.object({ timezone: z.string() }),
  epics: z.array(z.record(z.string(), z.unknown())),
  tasks: z.array(z.record(z.string(), z.unknown())),
  occurrences: z.array(z.record(z.string(), z.unknown())),
  ledger: z.array(z.record(z.string(), z.unknown())),
  albums: z.array(z.record(z.string(), z.unknown())),
  stickers: z.array(z.record(z.string(), z.unknown())),
  holdings: z.array(z.record(z.string(), z.unknown())),
  /**
   * Puzzles arrived after version 1, so they are optional and default to empty.
   *
   * Not a version bump: a backup taken before they existed has to keep
   * restoring, and bumping would refuse exactly the old file someone reaches
   * for when they most need it. The cost is the other direction — a new backup
   * restored by an old build drops its puzzles — and nobody downgrades.
   */
  puzzles: z.array(z.record(z.string(), z.unknown())).default([]),
  puzzlePieces: z.array(z.record(z.string(), z.unknown())).default([]),
  /**
   * A routine's agenda times, and a task's steps.
   *
   * `routineSlots` was **missing from every backup taken before this**: the
   * manifest names its tables by hand, and a child table nobody adds is a child
   * table silently dropped on restore. A routine came back with its schedule
   * and no times. Optional and defaulting to empty for the same reason puzzles
   * are — an old file has to keep restoring.
   */
  routineSlots: z.array(z.record(z.string(), z.unknown())).default([]),
  subtasks: z.array(z.record(z.string(), z.unknown())).default([]),
  /**
   * Each closed day's frozen grade. Without them a restore would recompute the
   * past from the routines as they are now — the rewrite freezing prevents.
   * Optional for the same reason as the tables above: old files still restore.
   */
  dayScores: z.array(z.record(z.string(), z.unknown())).default([]),
  /** Each week's frozen report, for the same reason. */
  weekReports: z.array(z.record(z.string(), z.unknown())).default([]),
  /** The home screen's rotating phrases. Optional, like every table added
   *  after version 1, so older files keep restoring. */
  motivationalPhrases: z.array(z.record(z.string(), z.unknown())).default([]),
  /**
   * The word bank — waiting words and the ones given to puzzles. The waiting
   * ones exist nowhere else: a CSV imported months ago may be long gone.
   * Optional for the same reason as the tables above: old files still restore.
   */
  vocabularyWords: z.array(z.record(z.string(), z.unknown())).default([]),
  /** Every image the data references — the irreplaceable half of a backup. */
  imageKeys: z.array(z.string()),
});
export type BackupManifest = z.infer<typeof backupManifestSchema>;

export const restoreResultSchema = z.object({
  restored: z.object({
    epics: z.int(),
    tasks: z.int(),
    occurrences: z.int(),
    ledger: z.int(),
    albums: z.int(),
    stickers: z.int(),
    holdings: z.int(),
    puzzles: z.int().default(0),
    puzzlePieces: z.int().default(0),
    routineSlots: z.int().default(0),
    subtasks: z.int().default(0),
    motivationalPhrases: z.int().default(0),
    vocabularyWords: z.int().default(0),
  }),
});
export type RestoreResult = z.infer<typeof restoreResultSchema>;

// ── Wallet ───────────────────────────────────────────────────────────────────

export const ledgerReasonSchema = z.enum([
  "task_reward",
  "album_unlock",
  "sticker_buy",
  "random_pull",
  "duplicate_sale",
  "puzzle_unlock",
  "piece_unlock",
]);
export type LedgerReason = z.infer<typeof ledgerReasonSchema>;

/**
 * One ledger row. `amountCoins` is signed — a reversal is a negative entry, not
 * a deletion, because the ledger is append-only by trigger (architecture.md §4.1).
 */
export const ledgerEntrySchema = z.object({
  id: idSchema,
  amountCoins: z.int(),
  reason: ledgerReasonSchema,
  occurrenceId: idSchema.nullable(),
  albumId: idSchema.nullable(),
  stickerId: idSchema.nullable(),
  createdAt: instantSchema,
});
export type LedgerEntry = z.infer<typeof ledgerEntrySchema>;

/** The balance is `SUM(ledger)`. It is never a column, never cached. */
export const walletSchema = z.object({ balance: z.int() });
export type Wallet = z.infer<typeof walletSchema>;

export const LEDGER_PAGE_DEFAULT = 50;
export const LEDGER_PAGE_MAX = 100;

/**
 * Keyset pagination, not OFFSET. The ledger is append-only and read
 * newest-first, so an offset silently skips or repeats rows as entries arrive
 * between pages. The cursor is opaque on purpose.
 */
export const ledgerQuerySchema = z.strictObject({
  cursor: z.string().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(LEDGER_PAGE_MAX).default(LEDGER_PAGE_DEFAULT),
});
export type LedgerQuery = z.infer<typeof ledgerQuerySchema>;

export const ledgerPageSchema = z.object({
  entries: z.array(ledgerEntrySchema),
  /** Null on the last page. */
  nextCursor: z.string().nullable(),
});
export type LedgerPage = z.infer<typeof ledgerPageSchema>;
