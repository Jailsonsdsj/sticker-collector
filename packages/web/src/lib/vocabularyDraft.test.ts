import { EMPTY_VOCABULARY } from "@sticker-collector/shared";
import { describe, expect, it } from "vitest";
import {
  draftVocabularyFrom,
  EMPTY_DRAFT_VOCABULARY,
  isDraftVocabularyEmpty,
  toVocabularyInput,
} from "./vocabularyDraft";

const harbour = {
  language: "en" as const,
  word: " harbour ",
  meaning: "A sheltered place for ships.",
  example: "",
  synonym: "port",
  translation: "porto",
};

describe("what the vocabulary sends", () => {
  it("trims, and sends an empty box as absent rather than as an empty string", () => {
    expect(toVocabularyInput(harbour)).toEqual({
      language: "en",
      word: "harbour",
      meaning: "A sheltered place for ships.",
      example: null,
      synonym: "port",
      translation: "porto",
    });
  });

  it("sends no translation for a Portuguese word, whatever is still in the box", () => {
    // Kept in the draft so flipping the toggle back loses nothing — but never sent.
    const draft = { ...harbour, language: "pt" as const };
    expect(toVocabularyInput(draft).translation).toBeNull();
    expect(draft.translation).toBe("porto");
  });
});

describe("knowing when nothing was written", () => {
  it("is empty at the start", () => {
    expect(isDraftVocabularyEmpty(EMPTY_DRAFT_VOCABULARY)).toBe(true);
  });

  it("counts spaces as nothing", () => {
    expect(isDraftVocabularyEmpty({ ...EMPTY_DRAFT_VOCABULARY, word: "   " })).toBe(true);
  });

  it("ignores a translation left behind on a Portuguese word", () => {
    expect(
      isDraftVocabularyEmpty({ ...EMPTY_DRAFT_VOCABULARY, language: "pt", translation: "x" }),
    ).toBe(true);
  });

  it("is not empty once any field that is sent has text", () => {
    expect(isDraftVocabularyEmpty({ ...EMPTY_DRAFT_VOCABULARY, synonym: "port" })).toBe(false);
  });
});

describe("seeding the edit form", () => {
  it("turns nulls into empty boxes", () => {
    expect(draftVocabularyFrom(EMPTY_VOCABULARY)).toEqual(EMPTY_DRAFT_VOCABULARY);
  });

  it("keeps what is stored", () => {
    const stored = { ...EMPTY_VOCABULARY, language: "pt" as const, word: "saudade" };
    expect(draftVocabularyFrom(stored)).toMatchObject({ language: "pt", word: "saudade" });
  });
});
