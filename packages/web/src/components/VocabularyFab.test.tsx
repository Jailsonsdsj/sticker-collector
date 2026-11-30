import { EMPTY_VOCABULARY, type Puzzle } from "@sticker-collector/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { saveCarouselOrder } from "../lib/carouselOrder";
import { loadFabPosition } from "../lib/fabPosition";
import { VocabularyFab } from "./VocabularyFab";

const puzzle = (id: string, completedAt: string | null, over: Partial<Puzzle> = {}): Puzzle => ({
  id,
  title: id,
  description: null,
  imageKey: `img/${"a".repeat(64)}.jpg`,
  imageWidth: 1536,
  imageHeight: 864,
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
  ...over,
});

function show(puzzles: Puzzle[]) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify(puzzles), { status: 200 })),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <VocabularyFab />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const fab = () => screen.findByRole("button", { name: /finished puzzles/i });

beforeEach(() => localStorage.clear());
afterEach(() => vi.unstubAllGlobals());

describe("whether it is there", () => {
  it("is absent until a puzzle is finished — a button onto nothing is clutter", async () => {
    show([puzzle("open", null)]);
    // Let the list arrive, then confirm it still is not drawn.
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByRole("button", { name: /finished puzzles/i })).not.toBeInTheDocument();
  });

  it("appears once one is", async () => {
    show([puzzle("done", "2026-08-02T00:00:00Z")]);
    expect(await fab()).toHaveAccessibleName(/\(1\)/);
  });
});

describe("tapping it", () => {
  it("opens the finished puzzles, and only those, with their words", async () => {
    const user = userEvent.setup();
    show([
      puzzle("The harbour", "2026-08-02T00:00:00Z", {
        vocabulary: { ...EMPTY_VOCABULARY, word: "harbour" },
      }),
      puzzle("Unfinished", null),
    ]);

    await user.click(await fab());

    const viewer = await screen.findByRole("dialog");
    // The title is in the header and the caption, as it is for a sticker.
    expect(within(viewer).getAllByText("The harbour").length).toBeGreaterThan(0);
    expect(within(viewer).queryByText("Unfinished")).not.toBeInTheDocument();
    expect(within(viewer).getByRole("heading", { name: "harbour" })).toBeInTheDocument();
    expect(within(viewer).getByText("1 of 1")).toBeInTheDocument();
    // A place to read, not a sticker to keep.
    expect(within(viewer).queryByRole("button", { name: /save image/i })).not.toBeInTheDocument();
  });

  it("shows a finished puzzle that has no word, too", async () => {
    const user = userEvent.setup();
    show([puzzle("Bare", "2026-08-02T00:00:00Z")]);

    await user.click(await fab());

    expect(within(await screen.findByRole("dialog")).getAllByText("Bare").length).toBeGreaterThan(
      0,
    );
  });

  it("opens in the order chosen in Settings", async () => {
    saveCarouselOrder("earliest");
    const user = userEvent.setup();
    show([puzzle("Later", "2026-08-09T00:00:00Z"), puzzle("Sooner", "2026-08-01T00:00:00Z")]);

    await user.click(await fab());

    const viewer = await screen.findByRole("dialog");
    expect(within(viewer).getAllByText("Sooner").length).toBeGreaterThan(0);
    expect(within(viewer).queryByText("Later")).not.toBeInTheDocument();
  });
});

describe("moving it", () => {
  it("is moved by a drag, not opened, and lands on the nearer side", async () => {
    show([puzzle("done", "2026-08-02T00:00:00Z")]);
    const button = await fab();

    // From its corner (right) to the far left of the screen.
    fireEvent.pointerDown(button, { clientX: 900, clientY: 600, pointerId: 1 });
    fireEvent.pointerMove(button, { clientX: 100, clientY: 300, pointerId: 1 });
    fireEvent.pointerUp(button, { clientX: 100, clientY: 300, pointerId: 1 });
    fireEvent.click(button);

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(loadFabPosition().side).toBe("left");
  });

  it("still opens on a tap that wobbled a little", async () => {
    show([puzzle("done", "2026-08-02T00:00:00Z")]);
    const button = await fab();

    fireEvent.pointerDown(button, { clientX: 900, clientY: 600, pointerId: 1 });
    fireEvent.pointerMove(button, { clientX: 902, clientY: 601, pointerId: 1 });
    fireEvent.pointerUp(button, { clientX: 902, clientY: 601, pointerId: 1 });
    fireEvent.click(button);

    expect(await screen.findByRole("dialog")).toBeInTheDocument();
  });
});
