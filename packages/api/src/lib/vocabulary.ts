import type { PuzzleVocabulary, Vocabulary } from "@sticker-collector/shared";
import type { puzzle } from "../db/schema";

type PuzzleRow = typeof puzzle.$inferSelect;
type VocabColumns = Pick<
  typeof puzzle.$inferInsert,
  | "vocabLanguage"
  | "vocabWord"
  | "vocabMeaning"
  | "vocabExample"
  | "vocabSynonym"
  | "vocabTranslation"
>;

/** No entry at all: what a puzzle created without vocabulary stores. */
const EMPTY: Vocabulary = {
  language: "en",
  word: null,
  meaning: null,
  example: null,
  synonym: null,
  translation: null,
};

/**
 * The wire entry as columns.
 *
 * **A Portuguese word has no translation**, and the rule lives here rather than
 * in the form: a client that switched a word to `pt` and left the old English
 * translation in its payload must not get it stored. The whole entry is written
 * every time, so a switch of language can never leave a field from before it.
 */
export function vocabularyColumns(input: Vocabulary | undefined): VocabColumns {
  const v = input ?? EMPTY;
  return {
    vocabLanguage: v.language,
    vocabWord: v.word,
    vocabMeaning: v.meaning,
    vocabExample: v.example,
    vocabSynonym: v.synonym,
    vocabTranslation: v.language === "en" ? v.translation : null,
  };
}

/** The columns as the client reads them. An unknown stored language reads as
 *  English rather than failing the whole list. */
export function toVocabulary(row: PuzzleRow): PuzzleVocabulary {
  return {
    language: row.vocabLanguage === "pt" ? "pt" : "en",
    word: row.vocabWord,
    meaning: row.vocabMeaning,
    example: row.vocabExample,
    synonym: row.vocabSynonym,
    translation: row.vocabLanguage === "pt" ? null : row.vocabTranslation,
  };
}
