import { describe, expect, it } from "vitest";
import { offerPrice, offerWeekEnd, offerWeekStart, unlockInputSchema } from "./offers";

describe("the offer price", () => {
  it("is half the unlock price", () => {
    expect(offerPrice(1000)).toBe(500);
  });

  it("rounds down, so it never costs more than the half it advertises", () => {
    expect(offerPrice(75)).toBe(37);
    expect(offerPrice(1)).toBe(0);
  });

  it("stays an integer for every price", () => {
    for (let p = 0; p < 500; p++) expect(Number.isInteger(offerPrice(p))).toBe(true);
  });
});

describe("the offer week", () => {
  it("starts on Monday — Monday-first, like every week in the app", () => {
    // 2026-12-03 is a Thursday.
    expect(offerWeekStart("2026-12-03")).toBe("2026-11-30");
  });

  it("treats Monday as its own start and Sunday as the last day", () => {
    expect(offerWeekStart("2026-11-30")).toBe("2026-11-30");
    expect(offerWeekStart("2026-12-06")).toBe("2026-11-30");
    expect(offerWeekStart("2026-12-07")).toBe("2026-12-07");
  });

  it("crosses a year boundary", () => {
    // 2027-01-01 is a Friday.
    expect(offerWeekStart("2027-01-01")).toBe("2026-12-28");
  });

  it("ends on the next Monday", () => {
    expect(offerWeekEnd("2026-11-30")).toBe("2026-12-07");
  });
});

describe("the unlock body", () => {
  it("accepts nothing, or the price the user was shown", () => {
    expect(unlockInputSchema.safeParse({}).success).toBe(true);
    expect(unlockInputSchema.safeParse({ price: 50 }).success).toBe(true);
  });

  it("refuses a fractional or negative price", () => {
    expect(unlockInputSchema.safeParse({ price: 2.5 }).success).toBe(false);
    expect(unlockInputSchema.safeParse({ price: -1 }).success).toBe(false);
  });
});
