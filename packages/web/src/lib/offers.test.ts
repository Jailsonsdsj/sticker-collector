import { describe, expect, it } from "vitest";
import { offerLastDayLabel, offerLookup } from "./offers";

const week = {
  weekStart: "2026-11-30",
  endsOn: "2026-12-07",
  items: [
    { kind: "album" as const, id: "a1", unlockPrice: 200, offerPrice: 100 },
    { kind: "puzzle" as const, id: "p1", unlockPrice: 90, offerPrice: 45 },
  ],
};

describe("looking up an offer", () => {
  it("finds the offer price by kind and id", () => {
    const offerFor = offerLookup(week);
    expect(offerFor("album", "a1")).toBe(100);
    expect(offerFor("puzzle", "p1")).toBe(45);
  });

  it("does not confuse an album with a puzzle of the same id", () => {
    expect(offerLookup(week)("puzzle", "a1")).toBeNull();
  });

  it("treats an offer still loading as nothing on offer, so no price is wrong", () => {
    expect(offerLookup(undefined)("album", "a1")).toBeNull();
  });
});

describe("the last day of the offer", () => {
  it("is the Sunday before the Monday it ends on", () => {
    expect(offerLastDayLabel("2026-12-07")).toMatch(/Sun/);
    expect(offerLastDayLabel("2026-12-07")).toMatch(/6/);
  });
});
