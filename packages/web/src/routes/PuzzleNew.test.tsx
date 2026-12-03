import type { AvailableWord } from "@sticker-collector/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PuzzleNew } from "./PuzzleNew";

/**
 * The real picker crops on a canvas, which jsdom does not have. Its only output
 * is the key of an image already stored, so a button that hands one over is the
 * same contract with the untestable half removed — and the picker has its own
 * tests for the half that is missing here.
 */
/** What the next press of a picker selects: one file, or a batch. */
let files: { key: string; name: string }[];

/**
 * Stateful, like the real picker: the selection is held in the picker's own
 * state and handed over **one image per step**, so the form re-renders between
 * them. A mock that delivered every file in one synchronous loop is how a
 * picker unmounted by the first image's re-render — losing the rest of the
 * selection — once passed every test here.
 */
vi.mock("../components/wizard/ImagePicker", async () => {
  const { useState } = await import("react");
  return {
    ImagePicker: ({
      label,
      onPicked,
    }: {
      label: string;
      onPicked: (key: string, size: { width: number; height: number }, fileName: string) => void;
    }) => {
      const [queue, setQueue] = useState<typeof files>([]);
      // A wide picture, because a puzzle now keeps the shape it arrived in.
      const deliver = (rest: typeof files) => {
        const [first, ...later] = rest;
        if (first) onPicked(first.key, { width: 1536, height: 864 }, first.name);
        setQueue(later);
      };
      return (
        <>
          <button type="button" onClick={() => deliver(files)}>
            {label}
          </button>
          {queue.length > 0 && (
            <button type="button" onClick={() => deliver(queue)}>
              Next picture
            </button>
          )}
        </>
      );
    },
  };
});

const key = (c: string) => `img/${c.repeat(64)}.jpg`;

/**
 * The screen, not the rules — those are `lib/puzzleDraft.ts`, tested without a
 * DOM. What matters here is the wiring: that the form cannot be submitted
 * before it is ready, that the sealed-forever warning is on screen before the
 * button rather than after it, and that the request carries the count.
 */

let fetchMock: ReturnType<typeof vi.fn>;
let queryClient: QueryClient;
/** What `GET /api/vocabulary/available` answers: the bank's free words. */
let bank: AvailableWord[];

const bankWord = (id: string, word: string): AvailableWord => ({
  id,
  language: "en",
  word,
  meaning: null,
  example: null,
  synonym: null,
  translation: null,
});

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function wrapper({ children }: { children: ReactNode }) {
  const router = createMemoryRouter(
    [
      { path: "/puzzles/new", element: children },
      { path: "/puzzles/:id", element: <p>the board</p> },
      { path: "/albums", element: <p>the shelf</p> },
    ],
    { initialEntries: ["/puzzles/new"] },
  );
  return (
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  );
}

beforeEach(() => {
  files = [{ key: key("a"), name: "Lagoa at dusk.jpeg" }];
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  // Plenty of free words by default: most of this file is not about the bank.
  bank = [bankWord("w1", "harbour"), bankWord("w2", "tide"), bankWord("w3", "reef")];
  fetchMock = vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
    if ((init?.method ?? "GET") === "POST") return json({ id: "p1" }, 201);
    if (url.startsWith("/api/vocabulary/available")) return json(bank);
    return json({});
  });
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => vi.unstubAllGlobals());

const open = () => render(<PuzzleNew />, { wrapper });
const seal = () => screen.getByRole("button", { name: "Create puzzle" });
const allPosted = () =>
  fetchMock.mock.calls
    .filter(([, init]) => init?.method === "POST")
    .map(([, init]) => JSON.parse(init.body as string));
const posted = () => allPosted()[0] ?? null;

describe("before it can be made", () => {
  it("will not seal an empty form", () => {
    open();
    expect(seal()).toBeDisabled();
  });

  it("says what is missing, one thing at a time", async () => {
    // A list of every fault at once is a wall of red on a form barely started.
    const user = userEvent.setup();
    open();

    expect(await screen.findByRole("alert")).toHaveTextContent(/title is required/i);
    await user.type(screen.getByLabelText(/title/i), "The harbour");
    expect(screen.getByRole("alert")).toHaveTextContent(/picture/i);
  });

  it("stays disabled with a title but no picture", async () => {
    const user = userEvent.setup();
    open();
    await user.type(screen.getByLabelText(/title/i), "The harbour");

    expect(seal()).toBeDisabled();
  });
});

describe("the choices it puts in front of you", () => {
  it("shows the cut for the count that is selected", () => {
    // The form opens on 144, which is 12 × 12, and the author should see the
    // shape before sealing.
    open();
    expect(screen.getByText(/cut 12 × 12/)).toBeInTheDocument();
  });

  it("re-cuts when the count changes", async () => {
    // Away from the default, deliberately. Clicking the preset the form already
    // opens on would assert the starting state and call it a change.
    const user = userEvent.setup();
    open();

    await user.click(screen.getByRole("button", { name: "48" }));

    expect(screen.getByText(/cut 6 × 8/)).toBeInTheDocument();
  });

  it("adds up what finishing it will cost", async () => {
    // Two small numbers multiply into a large one, and the prices are fixed
    // the moment it is made.
    const user = userEvent.setup();
    open();

    await user.click(screen.getByRole("button", { name: "12" }));

    // 500 to unlock, 12 pieces at 50.
    expect(screen.getByText("1100")).toBeInTheDocument();
  });

  it("warns that there is no edit, before the button rather than after", () => {
    open();
    expect(screen.getByText(/never edit it/i)).toBeInTheDocument();
  });
});

describe("making it", () => {
  const fill = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.type(screen.getByLabelText(/title/i), "The harbour");
    await user.click(screen.getByRole("button", { name: "Choose pictures" }));
  };

  it("names the puzzle after the picture's file when no title is typed", async () => {
    const user = userEvent.setup();
    open();

    await user.click(screen.getByRole("button", { name: "Choose pictures" }));

    expect(screen.getByLabelText(/title/i)).toHaveValue("Lagoa at dusk");
  });

  it("keeps a typed title when the picture arrives", async () => {
    const user = userEvent.setup();
    open();

    await fill(user);

    expect(screen.getByLabelText(/title/i)).toHaveValue("The harbour");
  });

  it("turns the button on once the picture is in", async () => {
    const user = userEvent.setup();
    open();
    expect(seal()).toBeDisabled();

    await fill(user);

    expect(seal()).toBeEnabled();
  });

  it("sends the piece count, never a grid", async () => {
    // One source of truth for the cut: the server derives rows and cols and
    // stores them, so two implementations can never disagree about one puzzle.
    const user = userEvent.setup();
    open();
    await fill(user);
    await user.click(screen.getByRole("button", { name: "96" }));

    await user.click(seal());

    await waitFor(() => expect(posted()).not.toBeNull());
    expect(posted()).toMatchObject({ title: "The harbour", pieces: 96 });
    expect(posted()).not.toHaveProperty("rows");
  });

  it("sends the prices as numbers, having held them as text", async () => {
    const user = userEvent.setup();
    open();
    await fill(user);

    await user.click(seal());

    await waitFor(() => expect(posted()).not.toBeNull());
    expect(posted()).toMatchObject({
      unlockPrice: 500,
      piecePrice: 50,
      randomPrice: 30,
      hideLocked: false,
    });
  });

  it("carries the hide-locked choice", async () => {
    const user = userEvent.setup();
    open();
    await fill(user);
    await user.click(screen.getByRole("checkbox"));

    await user.click(seal());

    await waitFor(() => expect(posted()).not.toBeNull());
    expect(posted()).toMatchObject({ hideLocked: true });
  });

  it("goes straight to the board it just made", async () => {
    // The first question after making a puzzle is what it looks like cut up.
    const user = userEvent.setup();
    open();
    await fill(user);

    await user.click(seal());

    expect(await screen.findByText("the board")).toBeInTheDocument();
  });

  it("stays put when the save fails, so the work is not lost", async () => {
    // The image is uploaded and the prices are typed. Closing costs both.
    fetchMock.mockImplementation(async (_url: string, init?: RequestInit) =>
      (init?.method ?? "GET") === "POST" ? json({ error: "nope" }, 500) : json({}),
    );
    const user = userEvent.setup();
    open();
    await fill(user);

    await user.click(seal());

    expect(await screen.findByText(/could not create/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/title/i)).toHaveValue("The harbour");
  });
});

describe("making several at once", () => {
  const pickThree = async (user: ReturnType<typeof userEvent.setup>) => {
    files = [
      { key: key("a"), name: "Harbour.jpg" },
      { key: key("b"), name: "Lagoa.png" },
      { key: key("c"), name: "Dunes.jpeg" },
    ];
    await user.click(screen.getByRole("button", { name: "Choose pictures" }));
    // Positioned one at a time, as the real sheet does.
    await user.click(await screen.findByRole("button", { name: "Next picture" }));
    await user.click(await screen.findByRole("button", { name: "Next picture" }));
  };

  it("lists each picture with a title taken from its file", async () => {
    const user = userEvent.setup();
    open();
    await pickThree(user);

    expect(screen.getByLabelText(/title 1/i)).toHaveValue("Harbour");
    expect(screen.getByLabelText(/title 2/i)).toHaveValue("Lagoa");
    expect(screen.getByLabelText(/title 3/i)).toHaveValue("Dunes");
    // The single Title field cannot name three puzzles, so it is gone.
    expect(screen.queryByLabelText(/^title$/i)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Create 3 puzzles" })).toBeEnabled();
  });

  it("makes one puzzle per picture with the same settings, then shows the shelf", async () => {
    const user = userEvent.setup();
    open();
    await pickThree(user);
    await user.click(screen.getByRole("button", { name: "48" }));
    await user.clear(screen.getByLabelText(/piece price/i));
    await user.type(screen.getByLabelText(/piece price/i), "10");

    await user.click(screen.getByRole("button", { name: "Create 3 puzzles" }));

    expect(await screen.findByText("the shelf")).toBeInTheDocument();
    const sent = allPosted();
    expect(sent.map((p) => p.title)).toEqual(["Harbour", "Lagoa", "Dunes"]);
    for (const payload of sent) {
      expect(payload).toMatchObject({ pieces: 48, piecePrice: 10, unlockPrice: 500 });
    }
  });

  it("totals one puzzle and the whole batch", async () => {
    const user = userEvent.setup();
    open();
    await pickThree(user);
    await user.click(screen.getByRole("button", { name: "12" }));

    // 500 + 12 × 50 each, three of them.
    expect(screen.getByText("1100")).toBeInTheDocument();
    expect(screen.getByText(/3300 for all 3/)).toBeInTheDocument();
  });

  it("can drop a picture from the batch", async () => {
    const user = userEvent.setup();
    open();
    await pickThree(user);

    await user.click(screen.getByRole("button", { name: "Remove Lagoa" }));

    expect(screen.getByRole("button", { name: "Create 2 puzzles" })).toBeInTheDocument();
  });

  it("keeps only the ones still to make when a save fails part-way", async () => {
    let calls = 0;
    fetchMock.mockImplementation(async (_url: string, init?: RequestInit) => {
      if ((init?.method ?? "GET") !== "POST") return json({});
      calls += 1;
      return calls === 2 ? json({ error: "nope" }, 500) : json({ id: `p${calls}` }, 201);
    });
    const user = userEvent.setup();
    open();
    await pickThree(user);

    await user.click(screen.getByRole("button", { name: "Create 3 puzzles" }));

    expect(await screen.findByText(/created 1 of 3/i)).toBeInTheDocument();
    // Harbour is made; Lagoa and Dunes are still listed for the retry.
    expect(screen.getByLabelText(/title 1/i)).toHaveValue("Lagoa");
    expect(screen.getByRole("button", { name: "Create 2 puzzles" })).toBeEnabled();
  });
});

describe("the vocabulary", () => {
  it("sends the word typed for a single puzzle, when the bank has none", async () => {
    bank = [];
    const user = userEvent.setup();
    open();
    await user.click(screen.getByRole("button", { name: "Choose pictures" }));
    await user.type(await screen.findByLabelText(/^word/i), "dusk");
    await user.type(screen.getByLabelText(/translation/i), "crepúsculo");

    await user.click(seal());

    await waitFor(() => expect(posted()).not.toBeNull());
    expect(posted().vocabulary).toMatchObject({ word: "dusk", translation: "crepúsculo" });
  });

  it("gives each picture the bank's next word, and asks for one past the end of it", async () => {
    // One free word, two pictures: the first is given it, the second must
    // have one typed — every new puzzle carries a word.
    bank = [bankWord("w1", "harbour")];
    files = [
      { key: key("a"), name: "Harbour.jpg" },
      { key: key("b"), name: "Lagoa.png" },
    ];
    const user = userEvent.setup();
    open();
    await user.click(screen.getByRole("button", { name: "Choose pictures" }));
    await user.click(await screen.findByRole("button", { name: "Next picture" }));

    // The first row's word is folded behind its name; the second is open, warned.
    expect(await screen.findByRole("button", { name: "Vocabulary for Harbour" })).toHaveTextContent(
      "Word: harbour",
    );
    expect(screen.getByText(/No free words in your bank/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Create 2 puzzles" })).toBeDisabled();

    await user.type(screen.getByLabelText(/^word/i), "lagoon");
    await user.click(screen.getByRole("button", { name: "Create 2 puzzles" }));

    await waitFor(() => expect(allPosted()).toHaveLength(2));
    expect(allPosted()[0]).toMatchObject({ vocabularyWordId: "w1" });
    expect(allPosted()[0].vocabulary).toBeUndefined();
    expect(allPosted()[1]).toMatchObject({ vocabulary: { word: "lagoon" } });
  });
});

describe("the word every new puzzle carries", () => {
  it("shows the bank's word and claims it on create", async () => {
    const user = userEvent.setup();
    open();
    await user.type(screen.getByLabelText(/title/i), "The harbour");
    await user.click(screen.getByRole("button", { name: "Choose pictures" }));

    expect(await screen.findByText("From your word bank")).toBeInTheDocument();
    await user.click(seal());

    await waitFor(() => expect(posted()).toMatchObject({ vocabularyWordId: "w1" }));
  });

  it("warns when the bank is empty and will not create until a word is typed", async () => {
    bank = [];
    const user = userEvent.setup();
    open();
    await user.type(screen.getByLabelText(/title/i), "The harbour");
    await user.click(screen.getByRole("button", { name: "Choose pictures" }));

    expect(await screen.findByText(/No free words in your bank/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /import more in Settings/ })).toBeInTheDocument();
    expect(seal()).toBeDisabled();

    await user.type(screen.getByLabelText(/^word/i), "reef");
    await user.click(seal());

    await waitFor(() => expect(posted()).toMatchObject({ vocabulary: { word: "reef" } }));
  });
});
