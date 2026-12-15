import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { WordFill } from "./WordFill";

/**
 * The button that gives bank words to puzzles made without one. The pairing
 * itself is the Worker's and tested there; this is when the button is offered
 * and what it says afterwards.
 */
const onFill = vi.fn();
const button = () => screen.queryByRole("button", { name: "Give them words" });

beforeEach(() => {
  onFill.mockReset().mockResolvedValue({ filled: 2, remaining: 0 });
});

describe("when it is offered", () => {
  it("is absent when every puzzle has a word", () => {
    const { container } = render(<WordFill wordless={0} available={5} onFill={onFill} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("says how many puzzles have no word", () => {
    render(<WordFill wordless={3} available={5} onFill={onFill} />);
    expect(screen.getByText(/have no word/)).toHaveTextContent("3 puzzles have no word.");
    expect(button()).toBeEnabled();
  });

  it("cannot be pressed with an empty bank, and says why", () => {
    render(<WordFill wordless={1} available={0} onFill={onFill} />);
    expect(screen.getByText(/has no word/)).toHaveTextContent("1 puzzle has no word.");
    expect(button()).toBeDisabled();
    expect(screen.getByText(/no free words/)).toBeInTheDocument();
  });
});

describe("filling", () => {
  it("reports how many puzzles got a word", async () => {
    const { rerender } = render(<WordFill wordless={2} available={5} onFill={onFill} />);
    await userEvent.click(button() as HTMLElement);

    expect(onFill).toHaveBeenCalledOnce();
    // The stats refetch to zero wordless; the result must outlive the button.
    rerender(<WordFill wordless={0} available={3} onFill={onFill} />);
    expect(await screen.findByRole("status")).toHaveTextContent("Gave a word to 2 puzzles.");
    expect(button()).toBeNull();
  });

  it("says how many are left when the bank runs out", async () => {
    onFill.mockResolvedValue({ filled: 1, remaining: 2 });
    render(<WordFill wordless={3} available={1} onFill={onFill} />);
    await userEvent.click(button() as HTMLElement);

    expect(await screen.findByRole("status")).toHaveTextContent(
      "Gave a word to 1 puzzle. 2 puzzles still need one — import more words.",
    );
  });

  it("says so when it fails", async () => {
    onFill.mockRejectedValue(new Error("offline"));
    render(<WordFill wordless={2} available={5} onFill={onFill} />);
    await userEvent.click(button() as HTMLElement);

    expect(await screen.findByRole("alert")).toHaveTextContent("Words could not be given.");
    expect(button()).toBeEnabled();
  });
});
