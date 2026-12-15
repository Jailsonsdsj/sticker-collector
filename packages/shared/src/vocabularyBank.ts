import { z } from "zod";
import { VOCAB_LANGUAGES, type Vocabulary, vocabularySchema } from "./schema";

/**
 * The word bank: vocabulary that exists before any picture does.
 *
 * Words are imported from a CSV, sit in the bank **available**, and are
 * **linked** to a puzzle when one is created — one word per puzzle, the oldest
 * imported first, so the order of the file is the order they are used in.
 * A puzzle keeps its own copy of the word it was given; the bank is the
 * inventory, not the display.
 */

/** The CSV's columns, in the order the template writes them. Only `word` is required. */
export const VOCABULARY_CSV_COLUMNS = [
  "language",
  "word",
  "meaning",
  "example",
  "synonym",
  "translation",
] as const;

/**
 * The template the Settings page hands out, which doubles as the format's
 * documentation: a header, an English row with every field, and a Portuguese
 * row showing that a `pt` word has no translation. A comma inside a field is
 * quoted, exactly as a spreadsheet exports it.
 */
export const VOCABULARY_CSV_TEMPLATE = [
  VOCABULARY_CSV_COLUMNS.join(","),
  'en,harbour,"A sheltered place on the coast where boats are kept.","The boats rocked gently in the harbour.",port,porto',
  "en,lighthouse,A tower with a bright light that guides ships.,The lighthouse flashed every ten seconds.,beacon,farol",
  "pt,saudade,Sentimento de falta de algo ou alguém.,Sinto saudade da praia.,nostalgia,",
].join("\n");

/** Rows per import request. Keeps every request well inside D1's per-call limits. */
export const VOCABULARY_IMPORT_MAX_ROWS = 200;

/**
 * Splits CSV text into rows of fields (RFC 4180).
 *
 * Handles quoted fields, a comma or a line break inside quotes, `""` as an
 * escaped quote, CRLF and LF endings, and a byte-order mark — the BOM is what
 * Excel puts at the start of a "CSV UTF-8" file, and left in place it makes the
 * first header read as `﻿language`. Blank lines are dropped.
 */
export function parseCsv(text: string): string[][] {
  const source = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;

  const endField = () => {
    row.push(field);
    field = "";
  };
  const endRow = () => {
    endField();
    if (row.some((value) => value.trim() !== "")) rows.push(row);
    row = [];
  };

  for (let i = 0; i < source.length; i++) {
    const char = source[i];
    if (quoted) {
      if (char === '"' && source[i + 1] === '"') {
        field += '"';
        i++;
      } else if (char === '"') {
        quoted = false;
      } else {
        field += char;
      }
    } else if (char === '"') {
      quoted = true;
    } else if (char === ",") {
      endField();
    } else if (char === "\n") {
      endRow();
    } else if (char !== "\r") {
      field += char;
    }
  }
  if (field !== "" || row.length > 0) endRow();
  return rows;
}

export interface CsvProblem {
  /** 1-based line in the file, counting the header as line 1. */
  line: number;
  message: string;
}

export interface ParsedVocabularyCsv {
  words: Vocabulary[];
  problems: CsvProblem[];
}

/**
 * Reads a vocabulary CSV into entries, reporting every row it cannot use.
 *
 * The header is required and matched by name, case-insensitively, so the
 * columns may come in any order and unknown ones are ignored. A row without a
 * word, or with a language other than `en`/`pt`, is reported and skipped
 * rather than failing the whole file. An empty language means `en`.
 *
 * Duplicates are not this function's business: the server knows what is
 * already in the bank, and it skips them there.
 */
export function readVocabularyCsv(text: string): ParsedVocabularyCsv {
  const [header, ...body] = parseCsv(text);
  if (!header) return { words: [], problems: [{ line: 1, message: "The file is empty." }] };

  const names = header.map((name) => name.trim().toLowerCase());
  const at = (column: (typeof VOCABULARY_CSV_COLUMNS)[number]) => names.indexOf(column);
  if (at("word") === -1) {
    return {
      words: [],
      problems: [{ line: 1, message: 'The header has no "word" column.' }],
    };
  }

  const words: Vocabulary[] = [];
  const problems: CsvProblem[] = [];

  body.forEach((cells, index) => {
    const line = index + 2;
    const cell = (column: (typeof VOCABULARY_CSV_COLUMNS)[number]) => {
      const i = at(column);
      return i === -1 ? "" : (cells[i] ?? "").trim();
    };

    const language = cell("language").toLowerCase() || "en";
    if (!(VOCAB_LANGUAGES as readonly string[]).includes(language)) {
      problems.push({ line, message: `Unknown language "${language}" — use en or pt.` });
      return;
    }

    const parsed = vocabularySchema.safeParse({
      language,
      word: cell("word"),
      meaning: cell("meaning"),
      example: cell("example"),
      synonym: cell("synonym"),
      translation: language === "en" ? cell("translation") : "",
    });
    if (!parsed.success) {
      problems.push({ line, message: "A field is too long." });
      return;
    }
    if (!parsed.data.word) {
      problems.push({ line, message: "The word is missing." });
      return;
    }
    words.push(parsed.data);
  });

  return { words, problems };
}

/** Case- and space-insensitive identity of a word: "Harbour " and "harbour" are one. */
export function wordKey(language: string, word: string): string {
  return `${language}:${word.trim().toLowerCase()}`;
}

/** An entry with a word — what the bank holds and what import sends. */
export const bankWordSchema = vocabularySchema.refine((v) => v.word !== null, {
  message: "a word is required",
  path: ["word"],
});

export const importVocabularySchema = z.strictObject({
  words: z.array(bankWordSchema).min(1).max(VOCABULARY_IMPORT_MAX_ROWS),
});
export type ImportVocabularyInput = z.input<typeof importVocabularySchema>;

export const importVocabularyResultSchema = z.object({
  imported: z.int().min(0),
  /** Already in the bank, or repeated within the same file. */
  duplicates: z.int().min(0),
});
export type ImportVocabularyResult = z.infer<typeof importVocabularyResultSchema>;

/** A word waiting in the bank, as the puzzle form previews it. */
export const availableWordSchema = z.object({
  id: z.string(),
  language: z.enum(VOCAB_LANGUAGES),
  word: z.string(),
  meaning: z.string().nullable(),
  example: z.string().nullable(),
  synonym: z.string().nullable(),
  translation: z.string().nullable(),
});
export type AvailableWord = z.infer<typeof availableWordSchema>;

export const vocabularyStatsSchema = z.object({
  /** In the bank, not yet given to a puzzle. */
  available: z.int().min(0),
  /** Given to a puzzle that still exists. */
  linked: z.int().min(0),
  /**
   * Live puzzles with no word at all — made before every puzzle had to carry
   * one. What *Give words to puzzles* would fill.
   */
  wordless: z.int().min(0),
});
export type VocabularyStats = z.infer<typeof vocabularyStatsSchema>;

/** What one fill did: puzzles that got a word, and those still without one. */
export const fillWordsResultSchema = z.object({
  filled: z.int().min(0),
  /** Still wordless because the bank ran out. */
  remaining: z.int().min(0),
});
export type FillWordsResult = z.infer<typeof fillWordsResultSchema>;
