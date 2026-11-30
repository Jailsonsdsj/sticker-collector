import {
  EMPTY_VOCABULARY,
  type PuzzleVocabulary,
  type VocabLanguage,
  type VocabularyInput,
} from "@sticker-collector/shared";

/**
 * A puzzle's vocabulary while it is being typed.
 *
 * Strings throughout, for the reason the price fields are strings: a cleared
 * box is empty, not null, and the form has to be able to hold "nothing yet"
 * without turning it into a value. `toVocabularyInput` is where empty becomes
 * absent.
 */
export interface DraftVocabulary {
  language: VocabLanguage;
  word: string;
  meaning: string;
  example: string;
  synonym: string;
  /** Portuguese. Only an English word has one; kept while PT is selected so
   *  flipping the toggle back and forth does not lose what was typed. */
  translation: string;
}

export const EMPTY_DRAFT_VOCABULARY: DraftVocabulary = {
  language: "en",
  word: "",
  meaning: "",
  example: "",
  synonym: "",
  translation: "",
};

/**
 * Seeded from a stored puzzle, for the edit form.
 *
 * Tolerates a puzzle with no `vocabulary` at all — a list cached before the
 * field existed — as an empty entry, rather than crashing the sheet.
 */
export function draftVocabularyFrom(stored: PuzzleVocabulary | undefined): DraftVocabulary {
  const v = stored ?? EMPTY_VOCABULARY;
  return {
    language: v.language,
    word: v.word ?? "",
    meaning: v.meaning ?? "",
    example: v.example ?? "",
    synonym: v.synonym ?? "",
    translation: v.translation ?? "",
  };
}

const text = (value: string): string | null => value.trim() || null;

/**
 * What goes on the wire. Empty boxes are absent, and a Portuguese word sends
 * no translation — the Worker drops one anyway, but a payload that says what
 * is meant is easier to read in a network tab than one the server corrects.
 */
export function toVocabularyInput(v: DraftVocabulary): VocabularyInput {
  return {
    language: v.language,
    word: text(v.word),
    meaning: text(v.meaning),
    example: text(v.example),
    synonym: text(v.synonym),
    translation: v.language === "en" ? text(v.translation) : null,
  };
}

/** Nothing typed in any field that would be sent. */
export function isDraftVocabularyEmpty(v: DraftVocabulary): boolean {
  const sent = toVocabularyInput(v);
  return !sent.word && !sent.meaning && !sent.example && !sent.synonym && !sent.translation;
}
