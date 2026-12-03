import { describe, expect, it } from "vitest";
import {
  DEFAULT_PIECES,
  type DraftAction,
  draftGrid,
  initialDraft,
  isBatch,
  isPristine,
  isSealable,
  type PuzzleDraft,
  reduce,
  titleFromFileName,
  toPayloads,
  totalCost,
  validate,
} from "./puzzleDraft";
import { EMPTY_DRAFT_VOCABULARY } from "./vocabularyDraft";

const KEY = `img/${"a".repeat(64)}.jpg`;
const PICTURE = {
  imageKey: KEY,
  width: 1536,
  height: 1536,
  title: "",
  vocabulary: EMPTY_DRAFT_VOCABULARY,
};

const ready = (over: Partial<PuzzleDraft> = {}): PuzzleDraft => ({
  ...initialDraft,
  title: "The harbour",
  pictures: [PICTURE],
  ...over,
});

/** The one payload a single-picture draft makes. */
const toPayload = (draft: PuzzleDraft) => toPayloads(draft)?.[0] ?? null;

const apply = (draft: PuzzleDraft, ...actions: DraftAction[]) => actions.reduce(reduce, draft);

describe("what the form refuses to seal", () => {
  it("wants a title", () => {
    expect(validate(ready({ title: "  " }))).toMatch(/title/i);
  });

  it("wants the picture, since there is nothing to cut up without it", () => {
    expect(validate(ready({ pictures: [] }))).toMatch(/picture/i);
  });

  it("refuses a price that is empty rather than reading it as free", () => {
    // The reason prices are strings: a cleared number field is neither 0 nor
    // NaN, and a draft that cannot hold "empty" turns a half-typed price into a
    // real one.
    expect(validate(ready({ unlockPrice: "" }))).toMatch(/unlock price/i);
    expect(validate(ready({ piecePrice: "" }))).toMatch(/piece price/i);
  });

  it("refuses a fraction and a negative", () => {
    expect(validate(ready({ piecePrice: "2.5" }))).not.toBeNull();
    expect(validate(ready({ piecePrice: "-1" }))).not.toBeNull();
  });

  it("allows free, which is a choice and not a mistake", () => {
    // Zero is a real answer: a puzzle you unlock for nothing still costs coins
    // per piece, and one with free pieces is a picture you assemble at leisure.
    expect(validate(ready({ unlockPrice: "0", piecePrice: "0" }))).toBeNull();
  });

  it("passes a draft that has everything", () => {
    expect(validate(ready())).toBeNull();
    expect(isSealable(ready())).toBe(true);
  });
});

describe("where the form starts", () => {
  it("opens on the numbers the author actually uses", () => {
    // Set from use, not guessed. Pinned here because they are the whole point
    // of the defaults: drifting one back to a "sensible" round number would
    // otherwise be a silent change to every puzzle made afterwards.
    expect(initialDraft.pieces).toBe(144);
    expect(initialDraft.unlockPrice).toBe("500");
    expect(initialDraft.piecePrice).toBe("50");
    expect(initialDraft.randomPrice).toBe("30");
  });

  it("offers the gamble out of the box, where it used to be off", () => {
    // An empty random price means no gamble at all, so a filled-in default is a
    // change of behaviour and not only of number.
    expect(toPayload(ready())?.randomPrice).toBe(30);
  });

  it("still lets the author turn the gamble off by clearing it", () => {
    expect(toPayload(ready({ randomPrice: "" }))?.randomPrice).toBeNull();
  });

  it("starts on a draft that only needs a title and a picture", () => {
    // Every default has to be a *valid* value. One that fails validation would
    // put an error on a form the user has not touched yet.
    expect(validate(ready())).toBeNull();
    expect(validate({ ...initialDraft, title: "x", pictures: [PICTURE] })).toBeNull();
  });
});

describe("leaving without saving", () => {
  it("is pristine before anything is touched", () => {
    expect(isPristine(initialDraft)).toBe(true);
  });

  it("is not pristine once a picture is picked", () => {
    // The image is already uploaded by then — the bytes are on the server and
    // the user has done real work.
    expect(
      isPristine(apply(initialDraft, { kind: "image", value: KEY, width: 1536, height: 864 })),
    ).toBe(false);
  });

  it("is not pristine once a price is changed", () => {
    expect(isPristine(apply(initialDraft, { kind: "piecePrice", value: "25" }))).toBe(false);
  });

  it("notices a title of only spaces is still nothing", () => {
    expect(isPristine(apply(initialDraft, { kind: "title", value: "   " }))).toBe(true);
  });
});

describe("what it will cost to finish", () => {
  it("is the unlock plus every piece", () => {
    // Two small numbers that multiply into a large one. Worth knowing before
    // the puzzle is immutable rather than after.
    expect(totalCost(ready({ unlockPrice: "200", piecePrice: "10", pieces: 48 }))).toBe(680);
  });

  it("counts a free unlock as free rather than as nothing typed", () => {
    expect(totalCost(ready({ unlockPrice: "0", piecePrice: "10", pieces: 12 }))).toBe(120);
  });

  it("treats an empty price as zero rather than NaN", () => {
    // The form shows this while the user is still typing.
    expect(totalCost(ready({ unlockPrice: "", piecePrice: "10", pieces: 12 }))).toBe(120);
  });
});

describe("the grid the form shows", () => {
  it("follows the preset", () => {
    expect(draftGrid(ready({ pieces: 48 }))).toEqual({ rows: 6, cols: 8 });
    expect(draftGrid(ready({ pieces: 144 }))).toEqual({ rows: 12, cols: 12 });
  });

  it("starts at a count worth playing", () => {
    expect(initialDraft.pieces).toBe(DEFAULT_PIECES);
    expect(draftGrid(initialDraft)).toEqual({ rows: 12, cols: 12 });
  });
});

describe("the payload", () => {
  it("is null until the draft is ready, so a bad form cannot be sent", () => {
    expect(toPayload(ready({ title: "" }))).toBeNull();
    expect(toPayloads(ready({ pictures: [] }))).toBeNull();
  });

  it("sends the count, not the grid — the server derives and stores that", () => {
    // One source of truth for the cut. If the client sent rows and cols, two
    // implementations of `gridFor` could disagree about the same puzzle.
    const payload = toPayload(ready({ pieces: 96 }));
    expect(payload).toMatchObject({ pieces: 96 });
    expect(payload).not.toHaveProperty("rows");
  });

  it("trims, and turns an empty description into null", () => {
    const payload = toPayload(ready({ title: "  The harbour  ", description: "   " }));
    expect(payload).toMatchObject({ title: "The harbour", description: null });
  });

  it("sends numbers, having held strings", () => {
    const payload = toPayload(ready({ unlockPrice: "200", piecePrice: "10" }));
    expect(payload).toMatchObject({ unlockPrice: 200, piecePrice: 10 });
  });

  it("carries the hide-locked choice", () => {
    expect(toPayload(ready({ hideLocked: true }))).toMatchObject({ hideLocked: true });
  });
});

describe("pricing the gamble", () => {
  it("is optional — a puzzle without one simply has no gamble", () => {
    expect(validate(ready({ randomPrice: "" }))).toBeNull();
    expect(toPayload(ready({ randomPrice: "" }))).toMatchObject({ randomPrice: null });
  });

  it("must be worth something once it is offered", () => {
    // A free pull is not a pull — the same floor an album's random price has.
    expect(validate(ready({ randomPrice: "0" }))).toMatch(/at least 1/i);
    expect(validate(ready({ randomPrice: "-5" }))).not.toBeNull();
    expect(validate(ready({ randomPrice: "2.5" }))).not.toBeNull();
  });

  it("passes it through as a number", () => {
    expect(toPayload(ready({ randomPrice: "40" }))).toMatchObject({ randomPrice: 40 });
  });

  it("counts as a change worth asking about before leaving", () => {
    expect(isPristine(apply(initialDraft, { kind: "randomPrice", value: "40" }))).toBe(false);
  });
});

describe("a title from the picture's file name", () => {
  const pick = (fileName: string): DraftAction => ({
    kind: "image",
    value: KEY,
    width: 1536,
    height: 864,
    fileName,
  });

  it("drops the extension, whatever it is", () => {
    expect(titleFromFileName("Lagoa at dusk.jpeg")).toBe("Lagoa at dusk");
    expect(titleFromFileName("harbour.PNG")).toBe("harbour");
    expect(titleFromFileName("IMG_2041.heic")).toBe("IMG_2041");
  });

  it("drops only the last one, so dots in the name survive", () => {
    expect(titleFromFileName("St. Ives 2024.03.jpg")).toBe("St. Ives 2024.03");
  });

  it("keeps a name that has no extension", () => {
    expect(titleFromFileName("harbour")).toBe("harbour");
  });

  it("fills an empty title", () => {
    expect(apply(initialDraft, pick("Lagoa at dusk.jpeg")).title).toBe("Lagoa at dusk");
  });

  it("never overwrites a title the author typed", () => {
    const draft = apply(initialDraft, { kind: "title", value: "The harbour" }, pick("a.jpg"));
    expect(draft.title).toBe("The harbour");
  });

  it("follows a replaced picture while the title is still the file's", () => {
    expect(apply(initialDraft, pick("first.jpg"), pick("second.png")).title).toBe("second");
  });

  it("stops following once the author edits it", () => {
    const draft = apply(
      initialDraft,
      pick("first.jpg"),
      { kind: "title", value: "My own name" },
      pick("second.png"),
    );
    expect(draft.title).toBe("My own name");
  });

  it("leaves the title alone when the name is nothing but an extension", () => {
    expect(apply(initialDraft, pick(".jpg")).title).toBe("");
  });
});

describe("several pictures at once", () => {
  const key = (c: string) => `img/${c.repeat(64)}.jpg`;
  const add = (c: string, fileName: string, width = 1536, height = 1536): DraftAction => ({
    kind: "addImage",
    value: key(c),
    width,
    height,
    fileName,
  });
  const three = () =>
    apply(initialDraft, add("a", "Harbour.jpg"), add("b", "Lagoa.png"), add("c", "Dunes.jpeg"));

  it("makes one puzzle per picture, each named after its own file", () => {
    const payloads = toPayloads(three());
    expect(payloads?.map((p) => [p.title, p.imageKey])).toEqual([
      ["Harbour", key("a")],
      ["Lagoa", key("b")],
      ["Dunes", key("c")],
    ]);
  });

  it("gives every one of them the same cut, prices and description", () => {
    const draft = apply(
      three(),
      { kind: "pieces", value: 48 },
      { kind: "unlockPrice", value: "200" },
      { kind: "piecePrice", value: "10" },
      { kind: "randomPrice", value: "" },
      { kind: "hideLocked", value: true },
      { kind: "description", value: "Summer 2026" },
    );
    for (const payload of toPayloads(draft) ?? []) {
      expect(payload).toMatchObject({
        pieces: 48,
        unlockPrice: 200,
        piecePrice: 10,
        randomPrice: null,
        hideLocked: true,
        description: "Summer 2026",
      });
    }
  });

  it("keeps each picture's own shape, since the server cuts by it", () => {
    const draft = apply(
      initialDraft,
      add("a", "wide.jpg", 1536, 864),
      add("b", "tall.jpg", 864, 1536),
    );
    expect(toPayloads(draft)?.map((p) => [p.imageWidth, p.imageHeight])).toEqual([
      [1536, 864],
      [864, 1536],
    ]);
    expect(draftGrid({ ...draft, pieces: 48 }, draft.pictures[0])).toEqual({ rows: 6, cols: 8 });
    expect(draftGrid({ ...draft, pieces: 48 }, draft.pictures[1])).toEqual({ rows: 8, cols: 6 });
  });

  it("carries the first picture's title over when a second arrives, typed or not", () => {
    const draft = apply(
      initialDraft,
      add("a", "Harbour.jpg"),
      { kind: "title", value: "My harbour" },
      add("b", "Lagoa.png"),
    );
    expect(isBatch(draft)).toBe(true);
    expect(draft.pictures.map((p) => p.title)).toEqual(["My harbour", "Lagoa"]);
  });

  it("lets each title be edited, and refuses a batch with one left blank", () => {
    const draft = apply(three(), { kind: "pictureTitle", imageKey: key("b"), value: " " });
    expect(validate(draft)).toMatch(/every puzzle needs a title/i);
    expect(toPayloads(draft)).toBeNull();

    const renamed = apply(draft, {
      kind: "pictureTitle",
      imageKey: key("b"),
      value: "Blue lagoon",
    });
    expect(toPayloads(renamed)?.[1]?.title).toBe("Blue lagoon");
  });

  it("ignores a picture picked twice rather than making it twice", () => {
    const draft = apply(three(), add("b", "Lagoa copy.png"));
    expect(draft.pictures).toHaveLength(3);
  });

  it("goes back to a single puzzle with that picture's title when one is left", () => {
    const draft = apply(initialDraft, add("a", "Harbour.jpg"), add("b", "Lagoa.png"), {
      kind: "removeImage",
      imageKey: key("a"),
    });
    expect(isBatch(draft)).toBe(false);
    expect(draft.title).toBe("Lagoa");
    expect(toPayloads(draft)?.[0]).toMatchObject({ title: "Lagoa", imageKey: key("b") });
  });

  it("drops the puzzles already made, so a retry cannot make them twice", () => {
    const draft = apply(three(), { kind: "created", count: 1 });
    expect(draft.pictures.map((p) => p.imageKey)).toEqual([key("b"), key("c")]);
    expect(apply(three(), { kind: "created", count: 2 }).title).toBe("Dunes");
  });

  it("is not pristine with pictures in it", () => {
    expect(isPristine(three())).toBe(false);
  });
});

describe("the vocabulary a puzzle carries", () => {
  const key = (c: string) => `img/${c.repeat(64)}.jpg`;
  const add = (c: string, fileName: string): DraftAction => ({
    kind: "addImage",
    value: key(c),
    width: 1536,
    height: 1536,
    fileName,
  });
  const word = (w: string) => ({ ...EMPTY_DRAFT_VOCABULARY, word: w });

  it("sends the form's word with a single puzzle", () => {
    const draft = apply(ready(), { kind: "vocabulary", value: word("harbour") });
    expect(toPayload(draft)?.vocabulary).toMatchObject({ language: "en", word: "harbour" });
  });

  it("sends an empty entry rather than none, so every field is explicit", () => {
    expect(toPayload(ready())?.vocabulary).toMatchObject({ word: null, translation: null });
  });

  it("gives each picture of a batch its own word", () => {
    const draft = apply(
      initialDraft,
      add("a", "Harbour.jpg"),
      add("b", "Lagoa.png"),
      { kind: "pictureVocabulary", imageKey: key("a"), value: word("harbour") },
      { kind: "pictureVocabulary", imageKey: key("b"), value: word("lagoon") },
    );
    expect(toPayloads(draft)?.map((p) => p.vocabulary?.word)).toEqual(["harbour", "lagoon"]);
  });

  it("hands the form's word to the first picture when a second arrives", () => {
    // The same hand-off the title makes: its own box is about to replace it.
    const draft = apply(
      initialDraft,
      add("a", "Harbour.jpg"),
      { kind: "vocabulary", value: word("harbour") },
      add("b", "Lagoa.png"),
    );
    expect(draft.pictures.map((p) => p.vocabulary.word)).toEqual(["harbour", ""]);
  });

  it("takes the last picture's word back when a batch shrinks to one", () => {
    const draft = apply(
      initialDraft,
      add("a", "Harbour.jpg"),
      add("b", "Lagoa.png"),
      { kind: "pictureVocabulary", imageKey: key("b"), value: word("lagoon") },
      { kind: "removeImage", imageKey: key("a") },
    );
    expect(draft.vocabulary.word).toBe("lagoon");
    expect(toPayload(draft)?.vocabulary?.word).toBe("lagoon");
  });

  it("counts a typed word as a change worth asking about before leaving", () => {
    expect(isPristine(apply(initialDraft, { kind: "vocabulary", value: word("x") }))).toBe(false);
  });
});

describe("the word every new puzzle needs", () => {
  const typed = { ...EMPTY_DRAFT_VOCABULARY, word: "reef" };
  const second = { ...PICTURE, imageKey: `img/${"b".repeat(64)}.jpg`, title: "Two" };
  const pair = (vocab = EMPTY_DRAFT_VOCABULARY) =>
    ready({
      pictures: [
        { ...PICTURE, title: "One" },
        { ...second, vocabulary: vocab },
      ],
    });

  it("needs nothing typed while the bank has a word for it", () => {
    expect(validate(ready(), 1)).toBeNull();
  });

  it("wants a typed word when the bank is empty", () => {
    expect(validate(ready(), 0)).toMatch(/word bank is empty/i);
    expect(validate(ready({ vocabulary: typed }), 0)).toBeNull();
  });

  it("wants a typed word only for the pictures past the end of the bank", () => {
    expect(validate(pair(), 1)).toMatch(/ran out/i);
    expect(validate(pair(typed), 1)).toBeNull();
  });

  it("claims the bank's words in picture order, then sends the typed ones", () => {
    const payloads = toPayloads(pair(typed), [{ id: "w1" }]);

    expect(payloads?.[0]).toMatchObject({ vocabularyWordId: "w1" });
    expect(payloads?.[0]?.vocabulary).toBeUndefined();
    expect(payloads?.[1]).toMatchObject({ vocabulary: { word: "reef" } });
    expect(payloads?.[1]?.vocabularyWordId).toBeUndefined();
  });

  it("makes nothing when a picture past the bank has no word", () => {
    expect(toPayloads(pair(), [{ id: "w1" }])).toBeNull();
  });
});
