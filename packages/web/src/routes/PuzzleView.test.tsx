import {
  EMPTY_VOCABULARY,
  MAX_PIECES_PER_UNLOCK,
  type PuzzleDetail,
} from "@sticker-collector/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PuzzleView } from "./PuzzleView";

/**
 * The board's own behaviour is `PuzzleBoard.test.tsx`; the arithmetic of the
 * transform is `lib/puzzleBoard.test.ts`. What is here is the money: what the
 * bar says, when the button is allowed, and what actually gets sent.
 */
let fetchMock: ReturnType<typeof vi.fn>;
let queryClient: QueryClient;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const puzzle = (over: Partial<PuzzleDetail> = {}): PuzzleDetail => ({
  id: "p1",
  title: "The harbour",
  description: null,
  imageKey: `img/${"a".repeat(64)}.jpg`,
  imageWidth: 1536,
  imageHeight: 1024,
  unlockPrice: 100,
  piecePrice: 25,
  randomPrice: 40,
  rows: 2,
  cols: 3,
  hideLocked: false,
  vocabulary: EMPTY_VOCABULARY,
  unlockedAt: "2026-08-01T00:00:00Z",
  completedAt: null,
  sealedAt: "2026-08-01T00:00:00Z",
  createdAt: "2026-08-01T00:00:00Z",
  ownedCount: 0,
  ownedPieces: [],
  ...over,
});

function open(board: PuzzleDetail = puzzle(), balance = 1000) {
  fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
    const read = (init?.method ?? "GET") === "GET";
    if (read && url.startsWith("/api/puzzles/")) return json(board);
    if (read && url.startsWith("/api/wallet")) return json({ balance });
    if (!read)
      return json({ balance, spentCoins: 0, puzzleId: "p1", pieces: [], completed: false }, 201);
    return json({});
  });
  const router = createMemoryRouter([{ path: "/puzzles/:id", element: <PuzzleView /> }], {
    initialEntries: ["/puzzles/p1"],
  });
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
}

/** Every tile, once the board has loaded. Anchored on the canvas rather than
 *  on a piece's name: at 144 pieces `/^Piece 1/` matches 1, 10, 11 and 12. */
const tiles = async () => {
  const canvas = await screen.findByTestId("puzzle-canvas");
  return [...canvas.querySelectorAll("button")];
};
const posted = () => {
  const call = fetchMock.mock.calls.find(([, init]) => init?.method === "POST");
  return call ? { url: call[0] as string, body: JSON.parse(call[1].body as string) } : null;
};

beforeEach(() => {
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => vi.unstubAllGlobals());

describe("a puzzle still locked", () => {
  it("offers to open it, at its own price", async () => {
    open(puzzle({ unlockedAt: null }));

    expect(await screen.findByRole("button", { name: "Unlock puzzle" })).toBeInTheDocument();
    expect(screen.getByText("100")).toBeInTheDocument();
  });

  it("will not sell a piece inside it", async () => {
    // The gate on the whole thing, mirrored from albums.
    open(puzzle({ unlockedAt: null }));

    for (const tile of await tiles()) expect(tile).toBeDisabled();
  });

  it("says so plainly when the wallet is short", async () => {
    open(puzzle({ unlockedAt: null }), 10);

    const button = await screen.findByRole("button", { name: "Not enough coins" });
    expect(button).toBeDisabled();
  });
});

describe("picking pieces", () => {
  it("shows the price once, on the bar, before anything is picked", async () => {
    // Never on a piece: the same number 144 times is noise.
    open(puzzle({ randomPrice: 0 }));
    await tiles();

    expect(screen.getByText("25")).toBeInTheDocument();
  });

  it("adds the selection up", async () => {
    const user = userEvent.setup();
    open();
    const all = await tiles();

    await user.click(all[0] as HTMLElement);
    await user.click(all[1] as HTMLElement);

    expect(screen.getByText("2 picked")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Unlock 50" })).toBeEnabled();
  });

  it("lets a piece be unpicked", async () => {
    const user = userEvent.setup();
    open();
    const all = await tiles();

    await user.click(all[0] as HTMLElement);
    await user.click(all[0] as HTMLElement);

    // Back to the random piece, which is what the button offers with nothing picked.
    expect(screen.getByRole("button", { name: "Unlock 40" })).toBeInTheDocument();
  });

  it("never offers a piece already owned", async () => {
    open(puzzle({ ownedPieces: [0], ownedCount: 1 }));
    const all = await tiles();

    expect(all[0]).toBeDisabled();
  });

  it("refuses to let the selection outrun the wallet", async () => {
    // The Worker answers 402, but a button that can only fail is a worse
    // button than one that is off.
    const user = userEvent.setup();
    open(puzzle(), 30);
    const all = await tiles();

    await user.click(all[0] as HTMLElement);
    await user.click(all[1] as HTMLElement);

    expect(screen.getByRole("button", { name: "Not enough coins" })).toBeDisabled();
  });
});

it("stops the selection at what one purchase can hold", async () => {
  // The cap is not a preference: the purchase is one batch — one payment and
  // one insert per piece — and that batch is the only all-or-nothing D1
  // offers. Past it the guarantee would have to be split across two.
  const user = userEvent.setup();
  open(puzzle({ rows: 12, cols: 12, piecePrice: 1 }));
  const all = await tiles();

  for (const tile of all.slice(0, MAX_PIECES_PER_UNLOCK + 1)) {
    await user.click(tile as HTMLElement);
  }

  expect(screen.getByText(`${MAX_PIECES_PER_UNLOCK} picked`)).toBeInTheDocument();
  expect(screen.getByRole("status")).toHaveTextContent(/at a time/i);
});

describe("buying them", () => {
  it("sends the whole selection as one purchase", async () => {
    // One payment, one batch. Two requests could not fail together.
    const user = userEvent.setup();
    open();
    const all = await tiles();
    await user.click(all[2] as HTMLElement);
    await user.click(all[4] as HTMLElement);

    await user.click(screen.getByRole("button", { name: "Unlock 50" }));

    await waitFor(() => expect(posted()).not.toBeNull());
    expect(posted()?.url).toBe("/api/puzzles/p1/pieces");
    expect(posted()?.body.pieces.sort()).toEqual([2, 4]);
  });

  it("clears the selection once they are bought", async () => {
    const user = userEvent.setup();
    open();
    const all = await tiles();
    await user.click(all[0] as HTMLElement);

    await user.click(screen.getByRole("button", { name: "Unlock 25" }));

    await waitFor(() => expect(screen.getByText("A random piece")).toBeInTheDocument());
  });

  it("keeps the selection when the purchase fails", async () => {
    // Nothing was half-bought, so the picks are still worth something.
    const user = userEvent.setup();
    open();
    const all = await tiles();
    await user.click(all[0] as HTMLElement);
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) =>
      (init?.method ?? "GET") === "GET"
        ? json(url.startsWith("/api/wallet") ? { balance: 1000 } : puzzle())
        : json({ error: "insufficient coins" }, 402),
    );

    await user.click(screen.getByRole("button", { name: "Unlock 25" }));

    expect(await screen.findByText(/could not buy/i)).toBeInTheDocument();
    expect(screen.getByText("1 picked")).toBeInTheDocument();
  });
});

describe("a puzzle already finished", () => {
  it("says so, and stops selling", async () => {
    open(puzzle({ completedAt: "2026-08-02T00:00:00Z", ownedPieces: [0, 1, 2, 3, 4, 5] }));

    expect(await screen.findByText(/picture is whole/i)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Unlock/ })).not.toBeInTheDocument();
  });
});

describe("deleting one", () => {
  it("is not offered on the board — the shelf card's ⋯ carries it", async () => {
    // The header used to hold a Delete, on the reasoning that deleting is a
    // decision made while looking at the thing. It is now on the tile, behind
    // a menu and a typed confirmation, which is the same reasoning served
    // without making the user open the puzzle to act on it.
    open();
    await screen.findByTestId("puzzle-canvas");

    expect(screen.queryByRole("button", { name: /delete/i })).not.toBeInTheDocument();
  });
});

describe("the board takes the screen", () => {
  it("offers a way back to the whole picture", async () => {
    // Zoomed into a corner, the way out should not be off the picture.
    open();
    expect(await screen.findByRole("button", { name: "Fit" })).toBeInTheDocument();
  });

  it("Fit actually puts it back", async () => {
    // jsdom measures nothing, so the board is given a size to fit inside —
    // otherwise there is no view to reset and the button cannot be told from
    // one that does nothing.
    class Observer {
      observe() {}
      disconnect() {}
    }
    vi.stubGlobal("ResizeObserver", Observer);
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({
      width: 300,
      height: 600,
      top: 0,
      left: 0,
      right: 300,
      bottom: 600,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    } as DOMRect);

    const user = userEvent.setup();
    open();
    const canvas = await screen.findByTestId("puzzle-canvas");
    const board = canvas.parentElement as HTMLElement;
    // Wait for the measurement to land before reading the opening view — the
    // first paint is the unmeasured one.
    // A 1536x1024 picture fitted into a 300x600 board is 300x200, centred.
    const fitted = "translate(0px, 200px) scale(1)";
    await waitFor(() => expect(canvas.style.transform).toBe(fitted));

    fireEvent.pointerDown(board, { pointerId: 1, clientX: 10, clientY: 10 });
    fireEvent.pointerDown(board, { pointerId: 2, clientX: 20, clientY: 20 });
    fireEvent.pointerMove(board, { pointerId: 1, clientX: 0, clientY: 0 });
    fireEvent.pointerMove(board, { pointerId: 2, clientX: 200, clientY: 200 });
    fireEvent.pointerUp(board, { pointerId: 1, clientX: 0, clientY: 0 });
    fireEvent.pointerUp(board, { pointerId: 2, clientX: 200, clientY: 200 });
    expect(canvas.style.transform).not.toBe(fitted);

    await user.click(screen.getByRole("button", { name: "Fit" }));

    expect(canvas.style.transform).toBe(fitted);
  });

  it("keeps progress and the buy row in one bar, with nothing between them", async () => {
    // They used to be a screen apart — the bar pinned to the bottom, the
    // progress left at the end of the scrolling column — which read as two
    // unrelated things saying different numbers about the same puzzle.
    open(puzzle({ ownedPieces: [0], ownedCount: 1 }));
    await tiles();

    const bar = document.querySelector(".app-column.fixed") as HTMLElement;
    expect(bar).toContainElement(screen.getByRole("progressbar"));
    expect(bar).toContainElement(screen.getByRole("button", { name: "Unlock 40" }));
  });

  it("still shows progress once it is finished, with the buy row gone", async () => {
    open(puzzle({ completedAt: "2026-08-02T00:00:00Z", ownedPieces: [0, 1, 2, 3, 4, 5] }));

    expect(await screen.findByText(/picture is whole/i)).toBeInTheDocument();
    expect(screen.getByRole("progressbar")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Unlock/ })).not.toBeInTheDocument();
  });
});

describe("the gamble", () => {
  const posts = (path: string) =>
    fetchMock.mock.calls.filter(([url, init]) => init?.method === "POST" && url === path);

  it("is what the one button offers with nothing picked", async () => {
    open(puzzle({ randomPrice: 40 }));

    expect(await screen.findByRole("button", { name: "Unlock 40" })).toBeEnabled();
    // One button, not a second one beside it.
    expect(screen.getAllByRole("button", { name: /^Unlock/ })).toHaveLength(1);
  });

  it("is absent when they did not, and the button waits for a pick", async () => {
    // Zero means "no gamble on this puzzle", never "free".
    open(puzzle({ randomPrice: 0 }));
    await tiles();

    expect(screen.getByRole("button", { name: "Unlock" })).toBeDisabled();
  });

  it("asks the Worker to pick, and names no piece", async () => {
    // A client that chose its own index would be buying a named piece at the
    // random price.
    const user = userEvent.setup();
    open(puzzle({ randomPrice: 40 }));

    await user.click(await screen.findByRole("button", { name: "Unlock 40" }));

    await waitFor(() => expect(posts("/api/puzzles/p1/pieces/random")).toHaveLength(1));
    const [, init] = posts("/api/puzzles/p1/pieces/random")[0] as [string, RequestInit];
    expect(init.body).toBeUndefined();
  });

  it("is off when the wallet cannot cover it", async () => {
    open(puzzle({ randomPrice: 40 }), 10);

    expect(await screen.findByRole("button", { name: "Not enough coins" })).toBeDisabled();
  });

  it("gives way to the picked pieces once there are some", async () => {
    // The button buys what is picked, at the picked price — never the gamble.
    const user = userEvent.setup();
    open(puzzle({ randomPrice: 40 }));
    const all = await tiles();

    await user.click(all[0] as HTMLElement);
    await user.click(screen.getByRole("button", { name: "Unlock 25" }));

    await waitFor(() => expect(posts("/api/puzzles/p1/pieces")).toHaveLength(1));
    expect(posts("/api/puzzles/p1/pieces/random")).toHaveLength(0);
  });

  it("plays the piece into its slot", async () => {
    // The animation is the point of the pull: a piece appearing without one is
    // indistinguishable from the board refetching.
    const user = userEvent.setup();
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      const read = (init?.method ?? "GET") === "GET";
      if (read && url.startsWith("/api/puzzles/")) return json(puzzle({ randomPrice: 40 }));
      if (read && url.startsWith("/api/wallet")) return json({ balance: 1000 });
      return json(
        { balance: 960, spentCoins: 40, puzzleId: "p1", pieces: [4], completed: false },
        201,
      );
    });
    const router = createMemoryRouter([{ path: "/puzzles/:id", element: <PuzzleView /> }], {
      initialEntries: ["/puzzles/p1"],
    });
    render(
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>,
    );

    await user.click(await screen.findByRole("button", { name: "Unlock 40" }));

    // The tile the Worker chose is the one the board can hand to the animation.
    await waitFor(() =>
      expect(document.querySelector('[data-piece-index="4"]')).toBeInTheDocument(),
    );
  });

  it("says so when the pull fails", async () => {
    const user = userEvent.setup();
    open(puzzle({ randomPrice: 40 }));
    await screen.findByRole("button", { name: "Unlock 40" });
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) =>
      (init?.method ?? "GET") === "GET"
        ? json(url.startsWith("/api/wallet") ? { balance: 1000 } : puzzle({ randomPrice: 40 }))
        : json({ error: "every piece is already yours" }, 409),
    );

    await user.click(screen.getByRole("button", { name: "Unlock 40" }));

    expect(await screen.findByText(/could not pull/i)).toBeInTheDocument();
  });
});

describe("the bar at the bottom", () => {
  it("shows what there is to spend, the way an album's buying screen does", async () => {
    // The number you check before deciding, on the screen where the deciding
    // happens. Without it the only way to know whether a piece is affordable is
    // to leave, look, and come back.
    open(puzzle({ unlockedAt: "2026-08-01T00:00:00Z" }), 1234);

    expect(await screen.findByText("1,234")).toBeInTheDocument();
  });

  it("shows it while the puzzle is still shut, since that is a purchase too", async () => {
    open(puzzle({ unlockedAt: null }), 1234);

    expect(await screen.findByText("1,234")).toBeInTheDocument();
  });

  it("writes the pieces inside the bar rather than beside it", async () => {
    // An album writes its percentage in the bar; a puzzle writes its pieces,
    // because that is the unit it is priced and bought in.
    open(puzzle({ unlockedAt: "2026-08-01T00:00:00Z", ownedPieces: [0, 1, 2] }));

    await screen.findByRole("progressbar");
    expect(screen.getAllByText("3/6").length).toBeGreaterThan(0);
  });

  it("keeps the progress readable to a screen reader as pieces, not a percentage", async () => {
    open(puzzle({ unlockedAt: "2026-08-01T00:00:00Z", ownedPieces: [0, 1, 2] }));

    expect(await screen.findByRole("progressbar", { name: /3 of 6 pieces/i })).toBeInTheDocument();
  });
});

describe("the details behind the i", () => {
  const info = () => screen.getByRole("button", { name: "Puzzle details" });

  it("sits left of the price, which is where it was asked for", async () => {
    // No gamble, so the bar shows the per-piece price rather than the random offer.
    open(puzzle({ unlockedAt: "2026-08-01T00:00:00Z", randomPrice: 0 }));
    await screen.findByRole("progressbar");

    const price = screen.getByText(/a\s*piece/i);
    // Node.DOCUMENT_POSITION_FOLLOWING is 4 — the price comes after the button.
    expect(info().compareDocumentPosition(price) & 4).toBeTruthy();
  });

  it("is there while the puzzle is still shut", async () => {
    // What it will cost is worth asking before paying to start, not only after.
    open(puzzle({ unlockedAt: null }));
    await screen.findByRole("progressbar");

    expect(info()).toBeInTheDocument();
  });

  it("is there once it is finished", async () => {
    open(puzzle({ ownedPieces: [0, 1, 2, 3, 4, 5], completedAt: "2026-08-09T00:00:00Z" }));
    await screen.findByRole("progressbar");

    expect(info()).toBeInTheDocument();
  });

  it("opens on a tap and shows what has gone into the puzzle", async () => {
    const user = userEvent.setup();
    // 100 to unlock, paid; 2 of 6 pieces at 25. Spent 150, 100 to go.
    open(puzzle({ ownedPieces: [0, 1] }));
    await screen.findByRole("progressbar");

    await user.click(info());

    expect(await screen.findByText("Time spent")).toBeVisible();
    expect(screen.getByText("2h 30m")).toBeInTheDocument();
    expect(screen.getByText("1h 40m")).toBeInTheDocument();
  });

  it("counts the unlock as still to pay while the puzzle is shut", async () => {
    const user = userEvent.setup();
    // Nothing paid: 100 + 6 x 25 = 250 to go, which is 4h 10m.
    open(puzzle({ unlockedAt: null }));
    await screen.findByRole("progressbar");

    await user.click(info());

    // `4h 10m` twice: with nothing paid, what remains IS the whole picture.
    expect(await screen.findByText("0m")).toBeVisible();
    expect(screen.getAllByText("4h 10m")).toHaveLength(2);
  });

  it("carries the description, and is the only place that does", async () => {
    // It used to sit above the picture, eating the height the full-bleed board
    // won back — prose you read once, above a picture you return to for weeks.
    const user = userEvent.setup();
    open(puzzle({ description: "Taken from the north pier." }));
    await screen.findByRole("progressbar");

    expect(screen.queryByText("Taken from the north pier.")).not.toBeVisible();

    await user.click(info());

    const shown = screen.getAllByText("Taken from the north pier.");
    expect(shown).toHaveLength(1);
    expect(shown[0]).toBeVisible();
  });

  it("stays shut until it is asked for", async () => {
    open();
    await screen.findByRole("progressbar");

    expect(screen.queryByText("Time spent")).not.toBeVisible();
  });
});

describe("finishing the picture", () => {
  /**
   * The whole screen, once, at the moment the last piece lands.
   *
   * Fake timers only for the clock: the celebration waits out the landing
   * flourish so the final piece is seen arriving rather than being covered by
   * an overlay on the same frame. `userEvent` needs the real ones.
   */
  const finishing = (start: Partial<PuzzleDetail> = {}) => {
    // Five of six owned; the sixth completes it.
    let board = puzzle({ ownedPieces: [0, 1, 2, 3, 4], ownedCount: 5, ...start });
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      const read = (init?.method ?? "GET") === "GET";
      if (read && url.startsWith("/api/puzzles/")) return json(board);
      if (read && url.startsWith("/api/wallet")) return json({ balance: 1000 });
      if (!read) {
        board = {
          ...board,
          ownedPieces: [0, 1, 2, 3, 4, 5],
          ownedCount: 6,
          completedAt: "2026-09-23T00:00:00Z",
        };
        return json(
          { balance: 900, spentCoins: 25, puzzleId: "p1", pieces: [5], completed: true },
          201,
        );
      }
      return json({});
    });
    const router = createMemoryRouter([{ path: "/puzzles/:id", element: <PuzzleView /> }], {
      initialEntries: ["/puzzles/p1"],
    });
    render(
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>,
    );
  };

  const congratulations = () => screen.queryByRole("dialog", { name: /is complete/ });

  it("covers the screen once the last piece is in", async () => {
    const user = userEvent.setup();
    finishing();
    await screen.findByTestId("puzzle-canvas");

    await user.click(await screen.findByRole("button", { name: "Unlock 40" }));

    await waitFor(() => expect(congratulations()).toBeInTheDocument(), { timeout: 4000 });
    expect(screen.getByText("Every piece of The harbour is in place.")).toBeInTheDocument();
  });

  it("waits for the last piece to be seen landing", async () => {
    // The flourish on the final piece IS the moment. An overlay thrown up on
    // the same frame it starts covers the thing being celebrated.
    const user = userEvent.setup();
    finishing();
    await screen.findByTestId("puzzle-canvas");

    await user.click(await screen.findByRole("button", { name: "Unlock 40" }));
    // The board has already caught up — every piece owned — and the overlay is
    // still not there. That gap is the landing being watched.
    await screen.findByRole("progressbar", { name: /6 of 6 pieces/ });

    expect(congratulations()).not.toBeInTheDocument();
    await waitFor(() => expect(congratulations()).toBeInTheDocument(), { timeout: 4000 });
  });

  it("says nothing when a finished puzzle is merely opened", async () => {
    // Confetti every time you look at something you finished last week is a
    // reward that has stopped meaning anything.
    open(
      puzzle({
        ownedPieces: [0, 1, 2, 3, 4, 5],
        ownedCount: 6,
        completedAt: "2026-09-01T00:00:00Z",
      }),
    );
    await screen.findByTestId("puzzle-canvas");

    await new Promise((resolve) => setTimeout(resolve, 2000));

    expect(congratulations()).not.toBeInTheDocument();
  });

  it("shows the picture at its own shape rather than cropped to a card", async () => {
    const user = userEvent.setup();
    finishing();
    await screen.findByTestId("puzzle-canvas");

    await user.click(await screen.findByRole("button", { name: "Unlock 40" }));
    await waitFor(() => expect(congratulations()).toBeInTheDocument(), { timeout: 4000 });

    const frame = document.querySelector("[data-part='cover']") as HTMLElement;
    expect(frame.getAttribute("style")).toContain("aspect-ratio: 1536 / 1024");
  });

  it("can be dismissed, leaving the finished board behind", async () => {
    const user = userEvent.setup();
    finishing();
    await screen.findByTestId("puzzle-canvas");
    await user.click(await screen.findByRole("button", { name: "Unlock 40" }));
    await waitFor(() => expect(congratulations()).toBeInTheDocument(), { timeout: 4000 });

    await user.click(screen.getByRole("button", { name: "See the picture" }));

    expect(congratulations()).not.toBeInTheDocument();
    expect(screen.getByTestId("puzzle-canvas")).toBeInTheDocument();
  });
});

describe("the word it teaches", () => {
  const vocabulary = { ...EMPTY_VOCABULARY, word: "harbour", meaning: "A sheltered place." };

  it("is kept back until the last piece is in", async () => {
    // It is part of what finishing pays; showing it early spends the reward.
    open(puzzle({ vocabulary, ownedPieces: [0] }));
    await tiles();

    expect(screen.queryByText("harbour")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "See the word" })).not.toBeInTheDocument();
  });

  it("appears under the finished picture, with a way to reach it", async () => {
    open(
      puzzle({ vocabulary, completedAt: "2026-08-02T00:00:00Z", ownedPieces: [0, 1, 2, 3, 4, 5] }),
    );

    expect(await screen.findByRole("heading", { name: "harbour" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "See the word" })).toBeInTheDocument();
  });

  it("offers nothing to see on a finished puzzle that has no word", async () => {
    open(puzzle({ completedAt: "2026-08-02T00:00:00Z", ownedPieces: [0, 1, 2, 3, 4, 5] }));
    await screen.findByText(/finished/i);

    expect(screen.queryByRole("button", { name: "See the word" })).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Vocabulary" })).not.toBeInTheDocument();
  });
});
