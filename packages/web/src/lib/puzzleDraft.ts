import {
  type CreatePuzzleInput,
  gridFor,
  PIECE_PRESETS,
  type PiecePreset,
} from "@sticker-collector/shared";
import {
  type DraftVocabulary,
  EMPTY_DRAFT_VOCABULARY,
  isDraftVocabularyEmpty,
  toVocabularyInput,
} from "./vocabularyDraft";

/**
 * The puzzle form, as state and rules rather than as a component.
 *
 * Same split as `albumDraft.ts`, for the same reason: a puzzle is **sealed on
 * creation**, so the whole screen is one long-lived form and nothing reaches
 * the server until the final POST except the image, which is uploaded as soon
 * as it is cropped. Everything that can be wrong about the form is decided
 * here, where it can be tested without a DOM.
 *
 * Prices are held as **strings**, not numbers. A number field that has been
 * cleared is neither 0 nor NaN — it is empty, and a draft that cannot represent
 * "empty" turns a half-typed price into a real one.
 */
export interface PuzzleDraft {
  /**
   * The title while there is at most one picture. With two or more, each
   * picture carries its own and this one is not read.
   */
  title: string;
  /** Shared by every puzzle the draft makes. */
  description: string;
  /**
   * The word, while there is at most one picture. Like `title`, a batch keeps
   * one per picture instead and this one is not read.
   */
  vocabulary: DraftVocabulary;
  /**
   * Every picture picked, in order. One picture is one puzzle; several is a
   * batch, each its own puzzle with the same cut and prices.
   *
   * Only stored images get here — the key arrives after the bytes are uploaded.
   */
  pictures: DraftPicture[];
  unlockPrice: string;
  piecePrice: string;
  /** One random locked piece. Empty means the author is not offering one. */
  randomPrice: string;
  pieces: PiecePreset;
  hideLocked: boolean;
  /**
   * The title as filled from the last picture's file name, or null.
   *
   * Lets a replaced picture rename a title nobody has touched since, without
   * ever overwriting one the author typed.
   */
  titleFromFile: string | null;
}

export interface DraftPicture {
  imageKey: string;
  /**
   * The stored master's shape.
   *
   * Carried because a puzzle keeps the picture it was imported at rather than
   * cropping it square, so nothing downstream can infer it — the grid follows
   * it and the board lays it out.
   */
  width: number;
  height: number;
  /** This picture's own title, read only in a batch. Filled from the file name. */
  title: string;
  /** This picture's own word, read only in a batch. */
  vocabulary: DraftVocabulary;
}

/** True once the draft makes more than one puzzle. */
export function isBatch(draft: PuzzleDraft): boolean {
  return draft.pictures.length > 1;
}

/**
 * The full 144: the author's own default, set from use rather than from guessing.
 *
 * It was 48, on the reasoning that a smaller puzzle is finishable at a sane
 * price. In practice every puzzle made was the big one — a picture worth
 * cutting up is worth cutting up properly — and starting two taps away from the
 * count you always pick is a form arguing with its user.
 */
export const DEFAULT_PIECES: PiecePreset = 144;

/**
 * Where the form starts.
 *
 * These are prices, not rules: every one of them is editable before sealing and
 * none is enforced anywhere. They are here so the common puzzle takes a title
 * and a picture and nothing else.
 *
 * Note what the random price being *filled in* means — a new puzzle now offers
 * the gamble by default, where an empty field means no gamble at all. Clearing
 * it is still how you opt out.
 */
export const initialDraft: PuzzleDraft = {
  title: "",
  description: "",
  vocabulary: EMPTY_DRAFT_VOCABULARY,
  pictures: [],
  unlockPrice: "500",
  piecePrice: "50",
  randomPrice: "30",
  pieces: DEFAULT_PIECES,
  hideLocked: false,
  titleFromFile: null,
};

/** `Sunset at Lagoa.jpeg` → `Sunset at Lagoa`. Only the last extension goes. */
export function titleFromFileName(fileName: string): string {
  return fileName.replace(/\.[^.]*$/, "").trim();
}

export type DraftAction =
  | { kind: "title"; value: string }
  | { kind: "description"; value: string }
  /** A single picture, replacing whatever is there. */
  | { kind: "image"; value: string; width: number; height: number; fileName?: string }
  /** One more picture. Two or more and the draft is a batch. */
  | { kind: "addImage"; value: string; width: number; height: number; fileName?: string }
  | { kind: "removeImage"; imageKey: string }
  | { kind: "pictureTitle"; imageKey: string; value: string }
  | { kind: "vocabulary"; value: DraftVocabulary }
  | { kind: "pictureVocabulary"; imageKey: string; value: DraftVocabulary }
  /** The first `count` pictures became puzzles and leave the draft. */
  | { kind: "created"; count: number }
  | { kind: "unlockPrice"; value: string }
  | { kind: "piecePrice"; value: string }
  | { kind: "randomPrice"; value: string }
  | { kind: "pieces"; value: PiecePreset }
  | { kind: "hideLocked"; value: boolean };

export function reduce(state: PuzzleDraft, action: DraftAction): PuzzleDraft {
  switch (action.kind) {
    case "title":
      return { ...state, title: action.value };
    case "description":
      return { ...state, description: action.value };
    case "image":
      return withTitleFrom({ ...state, pictures: [picture(action)] }, state, action.fileName);
    case "addImage": {
      // The same bytes twice is the same puzzle twice — almost certainly a
      // double pick rather than a wish, and the list is keyed by the image.
      if (state.pictures.some((p) => p.imageKey === action.value)) return state;
      if (state.pictures.length === 0) {
        return withTitleFrom({ ...state, pictures: [picture(action)] }, state, action.fileName);
      }
      // Going from one to two: the first picture takes the title shown for it
      // until now, typed or filled, since its own field is about to replace it.
      // The word goes with it, for the same reason.
      const pictures = state.pictures.map((p) =>
        state.pictures.length === 1
          ? { ...p, title: state.title, vocabulary: state.vocabulary }
          : p,
      );
      return { ...state, pictures: [...pictures, picture(action)] };
    }
    case "removeImage":
      return single(
        state,
        state.pictures.filter((p) => p.imageKey !== action.imageKey),
      );
    case "pictureTitle":
      return {
        ...state,
        pictures: state.pictures.map((p) =>
          p.imageKey === action.imageKey ? { ...p, title: action.value } : p,
        ),
      };
    case "vocabulary":
      return { ...state, vocabulary: action.value };
    case "pictureVocabulary":
      return {
        ...state,
        pictures: state.pictures.map((p) =>
          p.imageKey === action.imageKey ? { ...p, vocabulary: action.value } : p,
        ),
      };
    case "created":
      return single(state, state.pictures.slice(action.count));
    case "unlockPrice":
      return { ...state, unlockPrice: action.value };
    case "piecePrice":
      return { ...state, piecePrice: action.value };
    case "randomPrice":
      return { ...state, randomPrice: action.value };
    case "pieces":
      return { ...state, pieces: action.value };
    case "hideLocked":
      return { ...state, hideLocked: action.value };
  }
}

function picture(action: {
  value: string;
  width: number;
  height: number;
  fileName?: string;
}): DraftPicture {
  return {
    imageKey: action.value,
    width: action.width,
    height: action.height,
    title: action.fileName ? titleFromFileName(action.fileName) : "",
    vocabulary: EMPTY_DRAFT_VOCABULARY,
  };
}

/** Fills the title from a file name — only over nothing, or over what the
 *  previous file filled in, never over a title the author typed. */
function withTitleFrom(next: PuzzleDraft, prev: PuzzleDraft, fileName?: string): PuzzleDraft {
  const fromFile = fileName ? titleFromFileName(fileName) : "";
  const untouched = prev.title.trim() === "" || prev.title === prev.titleFromFile;
  if (!fromFile || !untouched) return next;
  return { ...next, title: fromFile, titleFromFile: fromFile };
}

/** Back down to one picture, its own title becomes the form's title again. */
function single(state: PuzzleDraft, pictures: DraftPicture[]): PuzzleDraft {
  const [only] = pictures;
  if (state.pictures.length > 1 && pictures.length === 1 && only) {
    return {
      ...state,
      pictures,
      title: only.title,
      titleFromFile: only.title,
      vocabulary: only.vocabulary,
    };
  }
  return { ...state, pictures };
}

/** Nothing typed and nothing picked — safe to leave without asking. */
export function isPristine(draft: PuzzleDraft): boolean {
  return (
    draft.title.trim() === "" &&
    draft.description.trim() === "" &&
    draft.pictures.length === 0 &&
    isDraftVocabularyEmpty(draft.vocabulary) &&
    draft.unlockPrice === initialDraft.unlockPrice &&
    draft.piecePrice === initialDraft.piecePrice &&
    draft.randomPrice === initialDraft.randomPrice &&
    draft.pieces === initialDraft.pieces &&
    draft.hideLocked === initialDraft.hideLocked
  );
}

/** A whole number of coins, or null. Empty is null, not zero. */
function coins(value: string): number | null {
  if (value.trim() === "") return null;
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : null;
}

/**
 * The one thing standing between the form and a puzzle that cannot be played.
 *
 * Returns the first problem, in the order the form reads — a list of every
 * fault at once is a wall of red on a form the user has barely started.
 */
/**
 * What is wrong with the draft, or null when it can be sealed.
 *
 * `freeWords` is how many words the bank has free. Picture *i* takes the
 * bank's *i*-th word, so a picture past the end of the bank needs a word typed
 * by hand — every new puzzle carries one. Defaulted to "plenty" so a caller
 * that is not asking about words is not told about them.
 */
export function validate(draft: PuzzleDraft, freeWords = Number.POSITIVE_INFINITY): string | null {
  if (isBatch(draft)) {
    if (draft.pictures.some((p) => p.title.trim() === "")) return "Every puzzle needs a title.";
    if (draft.pictures.some((p, i) => i >= freeWords && !p.vocabulary.word.trim())) {
      return "Your word bank ran out: type a word for every picture without one.";
    }
  } else {
    if (draft.title.trim() === "") return "A title is required.";
    if (draft.pictures.length === 0) return "Pick the picture to cut up.";
    if (freeWords === 0 && !draft.vocabulary.word.trim()) {
      return "Your word bank is empty: type a word for this puzzle.";
    }
  }
  if (coins(draft.unlockPrice) === null) {
    return "The unlock price must be a whole number of coins.";
  }
  if (coins(draft.piecePrice) === null) {
    return "The piece price must be a whole number of coins.";
  }
  if (!PIECE_PRESETS.includes(draft.pieces)) return "Pick how many pieces.";
  // Empty is a real answer — no gamble on this puzzle. A price that is *there*
  // has to be worth something: a free pull is not a pull.
  if (draft.randomPrice.trim() !== "") {
    const random = coins(draft.randomPrice);
    if (random === null || random < 1) return "A random piece must cost at least 1 coin.";
  }
  return null;
}

export function isSealable(draft: PuzzleDraft, freeWords?: number): boolean {
  return validate(draft, freeWords) === null;
}

/**
 * What finishing this puzzle costs, all in: the unlock plus every piece.
 *
 * Shown before sealing because the two prices are small numbers that multiply
 * into a large one — 144 pieces at 10 coins is a fortnight of tasks, and that
 * is worth knowing before the puzzle is immutable rather than after.
 */
export function totalCost(draft: PuzzleDraft): number {
  return (coins(draft.unlockPrice) ?? 0) + (coins(draft.piecePrice) ?? 0) * draft.pieces;
}

/**
 * The grid this many pieces will be cut into, for the form to show.
 *
 * Follows the picture once there is one: 48 pieces of a wide photo cut 6×8,
 * not 8×6. Before a picture is picked there is no shape to follow, so it falls
 * back to the balanced pair.
 */
export function draftGrid(draft: PuzzleDraft, picture = draft.pictures[0]) {
  return gridFor(draft.pieces, { width: picture?.width ?? 0, height: picture?.height ?? 0 });
}

/**
 * One create payload per picture, in order, or null when the draft is not
 * ready. The cut, the prices and the description are the same for all of them;
 * only the picture and the title differ.
 */
export function toPayloads(
  draft: PuzzleDraft,
  /** The bank's next words. Absent: not asking about the bank — every
   *  picture sends the word typed for it, as `validate`'s default assumes. */
  words?: readonly { id: string }[],
): CreatePuzzleInput[] | null {
  if (!isSealable(draft, words?.length)) return null;
  const batch = isBatch(draft);

  // Picture i claims the bank's i-th word; past the end of the bank, the word
  // typed for it. The server copies a bank entry itself, so only its id goes.
  const wordFor = (p: DraftPicture, i: number) => {
    const fromBank = words?.[i];
    return fromBank
      ? { vocabularyWordId: fromBank.id }
      : { vocabulary: toVocabularyInput(batch ? p.vocabulary : draft.vocabulary) };
  };

  return draft.pictures.map((p, i) => ({
    title: (batch ? p.title : draft.title).trim(),
    description: draft.description.trim() || null,
    imageKey: p.imageKey,
    imageWidth: p.width,
    imageHeight: p.height,
    unlockPrice: coins(draft.unlockPrice) ?? 0,
    piecePrice: coins(draft.piecePrice) ?? 0,
    randomPrice: draft.randomPrice.trim() === "" ? null : (coins(draft.randomPrice) ?? null),
    pieces: draft.pieces,
    hideLocked: draft.hideLocked,
    ...wordFor(p, i),
  }));
}
