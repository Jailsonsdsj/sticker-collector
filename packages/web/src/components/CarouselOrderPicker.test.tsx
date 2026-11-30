import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import { loadCarouselOrder } from "../lib/carouselOrder";
import { CarouselOrderPicker } from "./CarouselOrderPicker";

beforeEach(() => localStorage.clear());

describe("choosing the carousel's order", () => {
  it("offers the three orders, starting on last unlocked", () => {
    render(<CarouselOrderPicker />);
    expect(screen.getByRole("button", { name: "Last unlocked" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByRole("button", { name: "First unlocked" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Random" })).toBeInTheDocument();
  });

  it("remembers the choice on this device", async () => {
    const user = userEvent.setup();
    render(<CarouselOrderPicker />);

    await user.click(screen.getByRole("button", { name: "Random" }));

    expect(loadCarouselOrder()).toBe("random");
    expect(screen.getByRole("button", { name: "Random" })).toHaveAttribute("aria-pressed", "true");
  });
});
