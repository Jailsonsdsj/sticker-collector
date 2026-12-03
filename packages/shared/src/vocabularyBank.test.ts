import { describe, expect, it } from "vitest";
import {
  importVocabularySchema,
  parseCsv,
  readVocabularyCsv,
  VOCABULARY_CSV_TEMPLATE,
  wordKey,
} from "./vocabularyBank";

describe("parsing CSV", () => {
  it("splits plain rows", () => {
    expect(parseCsv("a,b\nc,d")).toEqual([
      ["a", "b"],
      ["c", "d"],
    ]);
  });

  it("keeps a comma and a line break inside quotes", () => {
    expect(parseCsv('"one, two","three\nfour"')).toEqual([["one, two", "three\nfour"]]);
  });

  it('reads "" inside quotes as one quote', () => {
    expect(parseCsv('"say ""hi"""')).toEqual([['say "hi"']]);
  });

  it("accepts CRLF endings and drops blank lines", () => {
    expect(parseCsv("a,b\r\n\r\nc,d\r\n")).toEqual([
      ["a", "b"],
      ["c", "d"],
    ]);
  });

  it("strips the byte-order mark Excel writes", () => {
    expect(parseCsv("﻿word\nsea")).toEqual([["word"], ["sea"]]);
  });

  it("keeps a trailing empty field", () => {
    expect(parseCsv("pt,saudade,")).toEqual([["pt", "saudade", ""]]);
  });
});

describe("reading a vocabulary file", () => {
  it("reads the template it hands out, every row", () => {
    const { words, problems } = readVocabularyCsv(VOCABULARY_CSV_TEMPLATE);

    expect(problems).toEqual([]);
    expect(words).toHaveLength(3);
    expect(words[0]).toMatchObject({
      language: "en",
      word: "harbour",
      meaning: "A sheltered place on the coast where boats are kept.",
      translation: "porto",
    });
  });

  it("matches columns by name, in any order, ignoring unknown ones", () => {
    const { words } = readVocabularyCsv("Word,Notes,Language\nsea,ignored,en");
    expect(words).toEqual([
      {
        language: "en",
        word: "sea",
        meaning: null,
        example: null,
        synonym: null,
        translation: null,
      },
    ]);
  });

  it("treats an empty language as English", () => {
    expect(readVocabularyCsv("language,word\n,tide").words[0]?.language).toBe("en");
  });

  it("drops a translation from a Portuguese word", () => {
    const { words } = readVocabularyCsv("language,word,translation\npt,mar,sea");
    expect(words[0]?.translation).toBeNull();
  });

  it("reports a row without a word, by its line, and keeps the rest", () => {
    const { words, problems } = readVocabularyCsv("word,meaning\n,orphan meaning\nsea,water");

    expect(words.map((w) => w.word)).toEqual(["sea"]);
    expect(problems).toEqual([{ line: 2, message: "The word is missing." }]);
  });

  it("reports an unknown language", () => {
    const { problems } = readVocabularyCsv("language,word\nfr,mer");
    expect(problems[0]).toMatchObject({ line: 2, message: expect.stringMatching(/fr/) });
  });

  it("refuses a file with no word column", () => {
    const { words, problems } = readVocabularyCsv("term,meaning\nsea,water");
    expect(words).toEqual([]);
    expect(problems[0]?.line).toBe(1);
  });

  it("says an empty file is empty", () => {
    expect(readVocabularyCsv("").problems[0]?.message).toMatch(/empty/);
  });
});

describe("word identity", () => {
  it("ignores case and surrounding space", () => {
    expect(wordKey("en", " Harbour ")).toBe(wordKey("en", "harbour"));
  });

  it("keeps the same spelling in two languages apart", () => {
    expect(wordKey("en", "mar")).not.toBe(wordKey("pt", "mar"));
  });
});

describe("the import payload", () => {
  it("refuses an entry without a word", () => {
    expect(importVocabularySchema.safeParse({ words: [{ language: "en" }] }).success).toBe(false);
  });

  it("refuses an empty import", () => {
    expect(importVocabularySchema.safeParse({ words: [] }).success).toBe(false);
  });
});
