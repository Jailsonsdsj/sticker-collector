import { env } from "cloudflare:test";
import type {
  AvailableWord,
  CreatePuzzleInput,
  FillWordsResult,
  ImportVocabularyResult,
  Puzzle,
  VocabularyInput,
  VocabularyStats,
} from "@sticker-collector/shared";
import { beforeEach, describe, expect, it } from "vitest";
import app from "../src/index";

/**
 * The word bank: words imported before any picture, handed to new puzzles
 * oldest first, one each, never twice.
 */

let token: string;
let userId: string;

async function makeUser() {
  const id = crypto.randomUUID();
  await env.DB.prepare(
    "INSERT INTO user (id,auth_key_hash,kdf_salt,kdf_iterations,timezone,created_at) VALUES (?,?,?,?,?,?)",
  )
    .bind(id, "h", "s", 600000, "UTC", "2026-07-01T00:00:00Z")
    .run();
  const { sign } = await import("hono/jwt");
  const iat = Math.floor(Date.now() / 1000);
  userId = id;
  token = await sign({ sub: id, iat, exp: iat + 3600 }, env.TOKEN_SIGNING_KEY, "HS256");
}

const call = (method: string, path: string, payload?: unknown) =>
  app.fetch(
    new Request(`http://x${path}`, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
        ...(method === "GET" ? {} : { "idempotency-key": crypto.randomUUID() }),
      },
      body: payload === undefined ? undefined : JSON.stringify(payload),
    }),
    env,
  );

const key = (n: number) => `img/${n.toString(16).padStart(64, "0")}.jpg`;

function puzzleBody(over: Partial<CreatePuzzleInput> = {}): CreatePuzzleInput {
  return {
    title: "Picture",
    description: null,
    imageKey: key(1),
    imageWidth: 1536,
    imageHeight: 1024,
    unlockPrice: 100,
    piecePrice: 10,
    pieces: 48,
    ...over,
  };
}

async function importWords(words: VocabularyInput[]): Promise<ImportVocabularyResult> {
  const res = await call("POST", "/api/vocabulary/import", { words });
  expect(res.status).toBe(201);
  return (await res.json()) as ImportVocabularyResult;
}

async function available(limit = 10): Promise<AvailableWord[]> {
  const res = await call("GET", `/api/vocabulary/available?limit=${limit}`);
  expect(res.status).toBe(200);
  return (await res.json()) as AvailableWord[];
}

async function stats(): Promise<VocabularyStats> {
  return (await (await call("GET", "/api/vocabulary/stats")).json()) as VocabularyStats;
}

beforeEach(makeUser);

describe("importing words", () => {
  it("adds every word, in the order of the file", async () => {
    const result = await importWords([{ word: "harbour" }, { word: "tide" }, { word: "reef" }]);

    expect(result).toEqual({ imported: 3, duplicates: 0 });
    expect((await available()).map((w) => w.word)).toEqual(["harbour", "tide", "reef"]);
  });

  it("keeps the whole entry", async () => {
    await importWords([
      { language: "en", word: "harbour", meaning: "A safe place for boats.", translation: "porto" },
    ]);

    expect((await available())[0]).toMatchObject({
      language: "en",
      word: "harbour",
      meaning: "A safe place for boats.",
      translation: "porto",
    });
  });

  it("skips a word already in the bank, ignoring case and spaces", async () => {
    await importWords([{ word: "harbour" }]);

    const result = await importWords([{ word: " Harbour " }, { word: "tide" }]);

    expect(result).toEqual({ imported: 1, duplicates: 1 });
  });

  it("skips a word repeated within the same file", async () => {
    expect(await importWords([{ word: "tide" }, { word: "TIDE" }])).toEqual({
      imported: 1,
      duplicates: 1,
    });
  });

  it("keeps the same spelling in two languages apart", async () => {
    expect(
      await importWords([
        { language: "en", word: "mar" },
        { language: "pt", word: "mar" },
      ]),
    ).toEqual({ imported: 2, duplicates: 0 });
  });

  it("refuses an entry with no word", async () => {
    const res = await call("POST", "/api/vocabulary/import", { words: [{ meaning: "orphan" }] });
    expect(res.status).toBe(400);
  });

  it("refuses more than 200 rows in one call", async () => {
    const words = Array.from({ length: 201 }, (_, i) => ({ word: `w${i}` }));
    const res = await call("POST", "/api/vocabulary/import", { words });
    expect(res.status).toBe(400);
  });

  it("writes more than one statement's worth of rows", async () => {
    // Ten rows fit in one INSERT under D1's 100-bind limit; 25 needs three.
    const words = Array.from({ length: 25 }, (_, i) => ({ word: `w${i}` }));
    expect((await importWords(words)).imported).toBe(25);
    expect((await stats()).available).toBe(25);
  });
});

describe("creating a puzzle from the bank", () => {
  it("copies the word onto the puzzle and links it", async () => {
    await importWords([{ word: "harbour", meaning: "A safe place for boats." }]);
    const [word] = await available();

    const res = await call("POST", "/api/puzzles", puzzleBody({ vocabularyWordId: word?.id }));

    expect(res.status).toBe(201);
    const made = (await res.json()) as Puzzle;
    expect(made.vocabulary).toMatchObject({ word: "harbour", meaning: "A safe place for boats." });
    expect(await available()).toEqual([]);
    expect(await stats()).toEqual({ available: 0, linked: 1, wordless: 0 });
  });

  it("never gives the same word to two puzzles", async () => {
    await importWords([{ word: "harbour" }]);
    const [word] = await available();

    const [a, b] = await Promise.all([
      call("POST", "/api/puzzles", puzzleBody({ vocabularyWordId: word?.id })),
      call("POST", "/api/puzzles", puzzleBody({ vocabularyWordId: word?.id })),
    ]);

    expect([a.status, b.status].sort()).toEqual([201, 409]);
    const puzzles = await env.DB.prepare("SELECT COUNT(*) AS n FROM puzzle WHERE user_id = ?")
      .bind(userId)
      .first<{ n: number }>();
    expect(puzzles?.n).toBe(1);
  });

  it("refuses another user's word", async () => {
    await importWords([{ word: "harbour" }]);
    const [word] = await available();
    await makeUser();

    const res = await call("POST", "/api/puzzles", puzzleBody({ vocabularyWordId: word?.id }));

    expect(res.status).toBe(409);
  });
});

describe("creating a puzzle by hand", () => {
  it("refuses a puzzle with no word at all", async () => {
    const res = await call("POST", "/api/puzzles", puzzleBody());
    expect(res.status).toBe(400);
  });

  it("accepts a typed word when the bank is empty, and records it as linked", async () => {
    const res = await call("POST", "/api/puzzles", puzzleBody({ vocabulary: { word: "reef" } }));

    expect(res.status).toBe(201);
    expect(await stats()).toEqual({ available: 0, linked: 1, wordless: 0 });
  });

  it("refuses a typed word while the bank still has one free", async () => {
    await importWords([{ word: "harbour" }]);

    const res = await call("POST", "/api/puzzles", puzzleBody({ vocabulary: { word: "reef" } }));

    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: "words available" });
  });
});

describe("deleting a puzzle", () => {
  it("returns its word to the bank", async () => {
    await importWords([{ word: "harbour" }]);
    const [word] = await available();
    const made = (await (
      await call("POST", "/api/puzzles", puzzleBody({ vocabularyWordId: word?.id }))
    ).json()) as Puzzle;

    await call("DELETE", `/api/puzzles/${made.id}`);

    expect((await available()).map((w) => w.word)).toEqual(["harbour"]);
    expect(await stats()).toEqual({ available: 1, linked: 0, wordless: 0 });
  });
});

/**
 * A puzzle the way one made before the bank existed looks: no word, nothing
 * linked. The API no longer makes these, so it is made with a typed word (the
 * bank must be empty at that moment) and then stripped. `createdAt` is set so
 * "oldest first" has something unambiguous to order.
 */
async function wordlessPuzzle(createdAt: string): Promise<string> {
  const res = await call("POST", "/api/puzzles", puzzleBody({ vocabulary: { word: "tmp" } }));
  expect(res.status).toBe(201);
  const { id } = (await res.json()) as Puzzle;
  await env.DB.batch([
    env.DB.prepare(
      `UPDATE puzzle SET vocab_word = NULL, vocab_meaning = NULL, vocab_example = NULL,
         vocab_synonym = NULL, vocab_translation = NULL, created_at = ? WHERE id = ?`,
    ).bind(createdAt, id),
    env.DB.prepare("DELETE FROM vocabulary_word WHERE puzzle_id = ?").bind(id),
  ]);
  return id;
}

async function wordOf(puzzleId: string) {
  return env.DB.prepare(
    "SELECT vocab_language AS language, vocab_word AS word, vocab_meaning AS meaning, vocab_translation AS translation FROM puzzle WHERE id = ?",
  )
    .bind(puzzleId)
    .first<{
      language: string;
      word: string | null;
      meaning: string | null;
      translation: string | null;
    }>();
}

async function linkedTo(puzzleId: string): Promise<string[]> {
  const { results } = await env.DB.prepare("SELECT word FROM vocabulary_word WHERE puzzle_id = ?")
    .bind(puzzleId)
    .all<{ word: string }>();
  return results.map((row) => row.word);
}

async function fill() {
  const res = await call("POST", "/api/vocabulary/fill");
  expect(res.status).toBe(200);
  return (await res.json()) as FillWordsResult;
}

describe("filling puzzles that have no word", () => {
  it("gives the oldest free words to the oldest puzzles, one each", async () => {
    const second = await wordlessPuzzle("2026-02-01T00:00:00Z");
    const first = await wordlessPuzzle("2026-01-01T00:00:00Z");
    await importWords([
      { word: "harbour", meaning: "A safe place for boats.", translation: "porto" },
      { word: "reef" },
      { word: "tide" },
    ]);
    expect(await stats()).toEqual({ available: 3, linked: 0, wordless: 2 });

    expect(await fill()).toEqual({ filled: 2, remaining: 0 });

    expect(await wordOf(first)).toEqual({
      language: "en",
      word: "harbour",
      meaning: "A safe place for boats.",
      translation: "porto",
    });
    expect(await linkedTo(first)).toEqual(["harbour"]);
    expect((await wordOf(second))?.word).toBe("reef");
    expect(await linkedTo(second)).toEqual(["reef"]);
    expect((await available()).map((w) => w.word)).toEqual(["tide"]);
    expect(await stats()).toEqual({ available: 1, linked: 2, wordless: 0 });
  });

  it("stops when the bank runs out and says how many are left", async () => {
    const oldest = await wordlessPuzzle("2026-01-01T00:00:00Z");
    await wordlessPuzzle("2026-02-01T00:00:00Z");
    await wordlessPuzzle("2026-03-01T00:00:00Z");
    await importWords([{ word: "harbour" }]);

    expect(await fill()).toEqual({ filled: 1, remaining: 2 });
    expect((await wordOf(oldest))?.word).toBe("harbour");
    expect(await stats()).toEqual({ available: 0, linked: 1, wordless: 2 });
  });

  it("leaves a puzzle alone that has a word, or anything else written", async () => {
    const typed = await wordlessPuzzle("2026-01-01T00:00:00Z");
    await call("PATCH", `/api/puzzles/${typed}`, { vocabulary: { word: "mine" } });
    const meaningOnly = await wordlessPuzzle("2026-02-01T00:00:00Z");
    await call("PATCH", `/api/puzzles/${meaningOnly}`, { vocabulary: { meaning: "kept" } });
    await importWords([{ word: "harbour" }]);

    expect(await fill()).toEqual({ filled: 0, remaining: 0 });
    expect((await wordOf(typed))?.word).toBe("mine");
    expect(await wordOf(meaningOnly)).toMatchObject({ word: null, meaning: "kept" });
    expect((await available()).map((w) => w.word)).toEqual(["harbour"]);
  });

  it("never fills a deleted puzzle", async () => {
    const gone = await wordlessPuzzle("2026-01-01T00:00:00Z");
    await call("DELETE", `/api/puzzles/${gone}`);
    await importWords([{ word: "harbour" }]);

    expect(await fill()).toEqual({ filled: 0, remaining: 0 });
    expect(await linkedTo(gone)).toEqual([]);
  });

  it("releases a word cleared in the Edit sheet, so the puzzle ends with one", async () => {
    // Made from the bank, then its word cleared by hand: the bank row still
    // points at a puzzle that shows nothing.
    await importWords([{ word: "harbour" }]);
    const [word] = await available();
    const made = (await (
      await call("POST", "/api/puzzles", puzzleBody({ vocabularyWordId: word?.id }))
    ).json()) as Puzzle;
    await call("PATCH", `/api/puzzles/${made.id}`, { vocabulary: {} });
    expect(await stats()).toMatchObject({ linked: 1, wordless: 1 });

    expect(await fill()).toEqual({ filled: 1, remaining: 0 });
    expect(await linkedTo(made.id)).toEqual(["harbour"]);
    expect((await wordOf(made.id))?.word).toBe("harbour");
  });

  it("never touches another user's puzzles or words", async () => {
    const theirs = await wordlessPuzzle("2026-01-01T00:00:00Z");
    await makeUser();
    await importWords([{ word: "harbour" }]);

    expect(await fill()).toEqual({ filled: 0, remaining: 0 });
    expect(await linkedTo(theirs)).toEqual([]);
    expect((await available()).map((w) => w.word)).toEqual(["harbour"]);
  });

  it("is not an error when there is nothing to fill", async () => {
    expect(await fill()).toEqual({ filled: 0, remaining: 0 });
  });
});

describe("the available preview", () => {
  it("lists oldest first, up to the limit asked for", async () => {
    await importWords([{ word: "a" }, { word: "b" }, { word: "c" }]);
    expect((await available(2)).map((w) => w.word)).toEqual(["a", "b"]);
  });
});
