import { EMPTY_VOCABULARY, type Puzzle } from "@sticker-collector/shared";
import { beforeEach, describe, expect, it } from "vitest";
import {
  carouselPuzzles,
  loadCarouselOrder,
  orderForCarousel,
  saveCarouselOrder,
} from "./carouselOrder";

const puzzle = (id: string, completedAt: string | null): Puzzle => ({
  id,
  title: id,
  description: null,
  imageKey: `img/${"a".repeat(64)}.jpg`,
  imageWidth: 1536,
  imageHeight: 1536,
  unlockPrice: 0,
  piecePrice: 0,
  randomPrice: 0,
  rows: 2,
  cols: 2,
  hideLocked: false,
  vocabulary: EMPTY_VOCABULARY,
  unlockedAt: completedAt,
  completedAt,
  sealedAt: "2026-08-01T00:00:00Z",
  createdAt: "2026-08-01T00:00:00Z",
  ownedCount: 0,
});

const shelf = [
  puzzle("middle", "2026-08-05T00:00:00Z"),
  puzzle("open", null),
  puzzle("first", "2026-08-01T00:00:00Z"),
  puzzle("last", "2026-08-09T00:00:00Z"),
];
const ids = (list: Puzzle[]) => list.map((p) => p.id);

describe("which puzzles are in the carousel", () => {
  it("holds finished puzzles only — an open one would give its picture away", () => {
    expect(ids(carouselPuzzles(shelf))).not.toContain("open");
    expect(carouselPuzzles(shelf)).toHaveLength(3);
  });
});

describe("the order", () => {
  it("puts the last finished first", () => {
    expect(ids(orderForCarousel(shelf, "latest"))).toEqual(["last", "middle", "first"]);
  });

  it("puts the first finished first", () => {
    expect(ids(orderForCarousel(shelf, "earliest"))).toEqual(["first", "middle", "last"]);
  });

  it("breaks a tie on id, so two puzzles finished together never swap between openings", () => {
    const same = [puzzle("b", "2026-08-01T00:00:00Z"), puzzle("a", "2026-08-01T00:00:00Z")];
    expect(ids(orderForCarousel(same, "earliest"))).toEqual(["a", "b"]);
    expect(ids(orderForCarousel([...same].reverse(), "earliest"))).toEqual(["a", "b"]);
  });

  it("shuffles from the draw it is given", () => {
    // Always drawing 0 moves each card to the front in turn: a known permutation.
    expect(ids(orderForCarousel(shelf, "random", () => 0))).toEqual(["middle", "last", "first"]);
  });

  it("can come out different from one opening to the next", () => {
    const draws = new Set<string>();
    for (let i = 0; i < 50; i++) draws.add(ids(orderForCarousel(shelf, "random")).join());
    expect(draws.size).toBeGreaterThan(1);
  });

  it("never drops or repeats a puzzle while shuffling", () => {
    expect(ids(orderForCarousel(shelf, "random")).sort()).toEqual(["first", "last", "middle"]);
  });

  it("leaves the list it was given alone", () => {
    const before = ids(shelf);
    orderForCarousel(shelf, "latest");
    expect(ids(shelf)).toEqual(before);
  });
});

describe("remembering the choice on this device", () => {
  beforeEach(() => localStorage.clear());

  it("starts on last unlocked", () => {
    expect(loadCarouselOrder()).toBe("latest");
  });

  it("keeps what was chosen", () => {
    saveCarouselOrder("random");
    expect(loadCarouselOrder()).toBe("random");
  });

  it("ignores a stored value it does not recognise", () => {
    localStorage.setItem("sc_carousel_order", "alphabetical");
    expect(loadCarouselOrder()).toBe("latest");
  });
});
