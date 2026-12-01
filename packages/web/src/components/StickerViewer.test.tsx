import type { OwnedSticker } from "@sticker-collector/shared";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import gsap from "gsap";
import { afterEach, describe, expect, it, vi } from "vitest";
import { saveSticker } from "../lib/saveImage";
import { SWIPE_COMMIT_PX } from "../lib/swipe";
import { StickerViewer } from "./StickerViewer";

vi.mock("../lib/saveImage", () => ({ saveSticker: vi.fn() }));

const key = (n: number) => `img/${n.toString(16).padStart(64, "0")}.jpg`;

const sticker = (over: Partial<OwnedSticker> = {}): OwnedSticker => ({
  id: "stk1",
  albumId: "alb1",
  imageKey: key(1),
  title: null,
  description: null,
  tier: "common",
  slotIndex: 0,
  quantity: 1,
  ...over,
});

const three = [
  sticker({ id: "a", imageKey: key(1), title: "Red Fox" }),
  sticker({ id: "b", imageKey: key(2), title: "Grey Wolf" }),
  sticker({ id: "c", imageKey: key(3), title: "Barn Owl" }),
];

function setup(index: number | null = 0, stickers = three) {
  const onIndex = vi.fn();
  const onClose = vi.fn();
  render(<StickerViewer stickers={stickers} index={index} onIndex={onIndex} onClose={onClose} />);
  return { onIndex, onClose };
}

/** The card itself, which is the only thing the gesture lives on now. */
const card = () => document.querySelector('[style*="touch-action"]') as HTMLElement;

/** A finger, tracked: down, a couple of moves, up. */
const swipe = (dx: number, dy = 0, element: HTMLElement = card()) => {
  fireEvent.pointerDown(element, { pointerType: "touch", clientX: 0, clientY: 0, pointerId: 1 });
  fireEvent.pointerMove(element, {
    pointerType: "touch",
    clientX: dx / 2,
    clientY: dy / 2,
    pointerId: 1,
  });
  fireEvent.pointerUp(element, { pointerType: "touch", clientX: dx, clientY: dy, pointerId: 1 });
};

describe("looking at one sticker", () => {
  it("shows its picture", () => {
    setup();
    expect(screen.getByRole("presentation", { hidden: true })).toBeInTheDocument();
  });

  it("shows the words the author wrote, in one block", () => {
    // One scrolling block, not a fixed title above a scrolling description:
    // that reads as two panels rather than a caption that happens to be long.
    render(
      <StickerViewer
        stickers={[sticker({ title: "Red Fox", description: "Seen at dusk." })]}
        index={0}
        onIndex={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    const heading = screen.getByRole("heading", { name: "Red Fox" });
    expect(screen.getByText("Seen at dusk.")).toBe(heading.nextElementSibling);
  });

  it("scrolls the block rather than the page", () => {
    render(
      <StickerViewer
        stickers={[sticker({ title: "Red Fox", description: "x".repeat(2000) })]}
        index={0}
        onIndex={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    // Open the drawer first: closed, it only peeks and nothing scrolls.
    fireEvent.click(screen.getByRole("button", { name: "Show description" }));
    const block = screen.getByRole("heading", { name: "Red Fox" }).parentElement as HTMLElement;
    expect(block.className).toContain("overflow-y-auto");
  });

  it("says nothing where the author wrote nothing", () => {
    render(<StickerViewer stickers={[sticker()]} index={0} onIndex={vi.fn()} onClose={vi.fn()} />);

    expect(screen.queryByRole("heading")).not.toBeInTheDocument();
  });

  it("closes on the close button", async () => {
    const user = userEvent.setup();
    const { onClose } = setup();

    await user.click(screen.getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("renders nothing at all when closed", () => {
    setup(null);
    expect(screen.queryByText(/of 3/)).not.toBeInTheDocument();
  });
});

describe("moving through the collection", () => {
  it("swipes left to the next one, without closing", () => {
    const { onIndex, onClose } = setup();

    swipe(-(SWIPE_COMMIT_PX + 10));

    expect(onIndex).toHaveBeenCalledWith(1);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("swipes right to go back, the way pages turn", () => {
    const { onIndex } = setup(1);

    swipe(SWIPE_COMMIT_PX + 10);

    expect(onIndex).toHaveBeenCalledWith(0);
  });

  it("ignores a drag down the page", () => {
    const { onIndex } = setup();
    swipe(-40, 200);
    expect(onIndex).not.toHaveBeenCalled();
  });

  it("stops at the ends rather than wrapping", () => {
    // Running off the end of a collection should stop, not silently start it
    // again — wrapping makes it impossible to tell you have reached the end.
    const { onIndex } = setup(0);
    swipe(SWIPE_COMMIT_PX + 10);
    expect(onIndex).not.toHaveBeenCalled();
  });

  it("moves with the arrow keys, which a swipe cannot do", () => {
    // The viewer is the only way to read a description, so it has to be
    // reachable without a touchscreen.
    const { onIndex } = setup();

    fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(onIndex).toHaveBeenCalledWith(1);
  });

  it("says where you are", () => {
    setup(1);
    expect(screen.getByText("2 of 3")).toBeInTheDocument();
  });
});

/** The viewer only animates when motion is welcome; jsdom answers "no" to every
 *  media query unless told otherwise. */
const withMotion = () =>
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query.includes("no-preference"),
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    onchange: null,
    dispatchEvent: () => false,
  }));

describe("sliding between stickers", () => {
  afterEach(() => vi.unstubAllGlobals());

  const renderAt = (index: number) => {
    const view = render(
      <StickerViewer stickers={three} index={index} onIndex={vi.fn()} onClose={vi.fn()} />,
    );
    return (next: number) =>
      view.rerender(
        <StickerViewer stickers={three} index={next} onIndex={vi.fn()} onClose={vi.fn()} />,
      );
  };

  it("enters from the side the last one left towards", async () => {
    withMotion();
    const fromTo = vi.spyOn(gsap, "fromTo").mockReturnValue({} as ReturnType<typeof gsap.fromTo>);
    const user = userEvent.setup();

    const go = renderAt(0);
    // Opening is not a step: the sheet is already animating itself in.
    expect(fromTo).not.toHaveBeenCalled();

    // Forward: the new sticker comes in from the right.
    await user.keyboard("{ArrowRight}");
    go(1);
    expect(fromTo.mock.calls[0]?.[1]).toMatchObject({ xPercent: 60 });

    // Back: from the left, or "previous" would feel identical to "next".
    await user.keyboard("{ArrowLeft}");
    go(0);
    expect(fromTo.mock.calls[1]?.[1]).toMatchObject({ xPercent: -60 });

    fromTo.mockRestore();
  });

  it("clears the throw's translation before entering, or it arrives from the wrong side", () => {
    // The card that flew out is the same node, parked at x = ±innerWidth. An
    // entry that sets only `xPercent` inherits that, starts on the side it
    // left towards, and slides back.
    withMotion();
    const fromTo = vi.spyOn(gsap, "fromTo").mockReturnValue({} as ReturnType<typeof gsap.fromTo>);

    const go = renderAt(0);
    go(1);

    expect(fromTo.mock.calls[0]?.[1]).toMatchObject({ x: 0, xPercent: 60 });
    fromTo.mockRestore();
  });

  it("changes the sticker without animating when motion is unwelcome", () => {
    const fromTo = vi.spyOn(gsap, "fromTo");

    const go = renderAt(0);
    go(1);

    expect(fromTo).not.toHaveBeenCalled();
    expect(screen.getByText("2 of 3")).toBeInTheDocument();
    fromTo.mockRestore();
  });
});

describe("saving a sticker to the device", () => {
  it("saves the one being looked at, under a name taken from its title", async () => {
    const user = userEvent.setup();
    setup(1);

    await user.click(screen.getByRole("button", { name: /save image/i }));

    expect(saveSticker).toHaveBeenCalledWith(key(2), "Grey Wolf");
  });

  it("says so when it fails, instead of failing silently", async () => {
    vi.mocked(saveSticker).mockRejectedValueOnce(new Error("nope"));
    const user = userEvent.setup();
    setup(0);

    await user.click(screen.getByRole("button", { name: /save image/i }));

    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(/could not be saved/i));
  });

  it("labels the button rather than writing the word Download", () => {
    setup(0);

    const button = screen.getByRole("button", { name: /save image/i });
    // Icon only, by request — but an icon with no accessible name is a button
    // nobody who cannot see it can use.
    expect(button).toHaveTextContent("");
    expect(button).toHaveAccessibleName();
  });
});

describe("the card follows the finger", () => {
  afterEach(() => vi.unstubAllGlobals());

  const withMotion = () =>
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query.includes("no-preference"),
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      onchange: null,
      dispatchEvent: () => false,
    }));

  const drag = (dx: number, dy = 0) => {
    fireEvent.pointerDown(card(), { pointerType: "touch", clientX: 0, clientY: 0, pointerId: 1 });
    fireEvent.pointerMove(card(), { pointerType: "touch", clientX: dx, clientY: dy, pointerId: 1 });
  };

  it("takes the frames away from the browser, and only on the card", () => {
    // The bug: the gesture sampled its start and end and let the browser own
    // everything between, so a horizontal drag scrolled the album underneath
    // while the picture sat still.
    setup();

    expect(card().style.touchAction).toBe("none");
    // The caption below still scrolls — the fix is not "stop all scrolling".
    expect((card().parentElement as HTMLElement).style.touchAction).toBe("");
  });

  it("moves and tilts under the finger, before anything is released", () => {
    const set = vi.spyOn(gsap, "set").mockReturnValue({} as ReturnType<typeof gsap.set>);
    setup();

    drag(-60);

    const applied = set.mock.calls[0]?.[1] as { x: number; rotation: number; opacity: number };
    expect(applied.x).toBe(-60);
    // Tilt and fade follow the drag; a card that only slides reads as a
    // scrollbar, not as a thing being thrown.
    expect(applied.rotation).toBeLessThan(0);
    expect(applied.opacity).toBeLessThan(1);
    set.mockRestore();
  });

  it("resists at the ends instead of pretending there is more", () => {
    const set = vi.spyOn(gsap, "set").mockReturnValue({} as ReturnType<typeof gsap.set>);
    setup(0);

    drag(80); // back, from the first sticker

    const applied = set.mock.calls[0]?.[1] as { x: number };
    expect(applied.x).toBe(20);
    set.mockRestore();
  });

  it("throws a committed card off the screen before stepping", async () => {
    withMotion();
    const to = vi.spyOn(gsap, "to").mockImplementation((_target, vars) => {
      (vars as { onComplete?: () => void }).onComplete?.();
      return {} as ReturnType<typeof gsap.to>;
    });
    const { onIndex } = setup();

    swipe(-(SWIPE_COMMIT_PX + 10));

    const flight = to.mock.calls[0]?.[1] as { x: number; opacity: number };
    expect(flight.x).toBeLessThan(0);
    expect(flight.opacity).toBe(0);
    // And the step happens after the flight, not instead of it.
    expect(onIndex).toHaveBeenCalledWith(1);
    to.mockRestore();
  });

  it("springs a released card back when the swipe was not enough", () => {
    withMotion();
    const to = vi.spyOn(gsap, "to").mockReturnValue({} as ReturnType<typeof gsap.to>);
    const { onIndex } = setup();

    swipe(-30);

    expect(onIndex).not.toHaveBeenCalled();
    // Back to zero, not cut back: a card that teleports home reads as a missed
    // gesture.
    expect(to.mock.calls[0]?.[1]).toMatchObject({ x: 0, rotation: 0, opacity: 1 });
    to.mockRestore();
  });
});

describe("showing something other than a sticker", () => {
  const puzzleItem = {
    id: "p1",
    imageKey: key(9),
    title: "The harbour",
    description: null,
    caption: <p>the word goes here</p>,
  };

  it("shows the whole picture, whatever its shape", () => {
    // A puzzle is never cropped (P9-07): contained, a landscape picture and a
    // portrait sticker are both shown whole and centred.
    render(<StickerViewer stickers={[puzzleItem]} index={0} onIndex={vi.fn()} onClose={vi.fn()} />);
    expect(document.querySelector("img")?.className).toContain("object-contain");
  });

  it("renders the caption under the title", () => {
    render(<StickerViewer stickers={[puzzleItem]} index={0} onIndex={vi.fn()} onClose={vi.fn()} />);
    expect(screen.getByText("the word goes here")).toBeInTheDocument();
  });

  it("can leave the download button out", () => {
    render(
      <StickerViewer
        stickers={[puzzleItem]}
        index={0}
        onIndex={vi.fn()}
        onClose={vi.fn()}
        downloadable={false}
      />,
    );
    expect(screen.queryByRole("button", { name: /save image/i })).not.toBeInTheDocument();
  });
});

describe("the words slide up over the picture", () => {
  const described = [
    sticker({ id: "a", title: "Red Fox", description: "Seen at dusk." }),
    sticker({ id: "b", imageKey: key(2), title: "Grey Wolf" }),
  ];
  const grabber = () => screen.getByRole("button", { name: /description/i });

  it("starts closed, peeking, with a grabber that says what it does", () => {
    setup(0, described);
    expect(grabber()).toHaveAttribute("aria-expanded", "false");
  });

  it("opens on a swipe up and closes on a swipe down", () => {
    setup(0, described);

    swipe(0, -(SWIPE_COMMIT_PX + 10));
    expect(grabber()).toHaveAttribute("aria-expanded", "true");

    swipe(0, SWIPE_COMMIT_PX + 10);
    expect(grabber()).toHaveAttribute("aria-expanded", "false");
  });

  it("opens from the grabber without a swipe", async () => {
    const user = userEvent.setup();
    setup(0, described);

    await user.click(grabber());
    expect(grabber()).toHaveAttribute("aria-expanded", "true");
  });

  it("turns the page from the words, not only from the picture", () => {
    // The slide is one page: a sideways swipe on the caption moves all of it.
    const { onIndex } = setup(0, described);

    swipe(-(SWIPE_COMMIT_PX + 10), 0, screen.getByText("Seen at dusk."));
    expect(onIndex).toHaveBeenCalledWith(1);
  });

  it("does not appear when there is nothing to read", () => {
    setup(0, [sticker()]);
    expect(screen.queryByRole("button", { name: /description/i })).not.toBeInTheDocument();
  });
});

describe("the full-size view", () => {
  const openZoom = () => fireEvent.click(screen.getByRole("button", { name: /full size/i }));
  const zoomView = () => screen.queryByRole("dialog", { name: "Full size image" });

  it("opens when the picture is tapped", () => {
    setup();
    openZoom();
    expect(zoomView()).toBeInTheDocument();
  });

  it("does not open at the end of a swipe", () => {
    // The click that ends a drag lands on the picture; it was a swipe.
    setup(1);
    swipe(-30);
    fireEvent.click(screen.getByRole("button", { name: /full size/i }));
    expect(zoomView()).not.toBeInTheDocument();
  });

  it("zooms in and out, and fits back to the screen", async () => {
    const user = userEvent.setup();
    setup();
    openZoom();

    expect(screen.getByRole("button", { name: "Zoom out" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Fit" })).toBeDisabled();

    await user.click(screen.getByRole("button", { name: "Zoom in" }));
    expect(screen.getByText("150%")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Fit" }));
    expect(screen.getByText("100%")).toBeInTheDocument();
  });

  it("closes on its own close button, leaving the viewer open", async () => {
    const user = userEvent.setup();
    const { onClose } = setup();
    openZoom();

    const closes = screen.getAllByRole("button", { name: "Close" });
    await user.click(closes[closes.length - 1] as HTMLElement);

    expect(zoomView()).not.toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("closes on Escape without closing the viewer behind it", () => {
    const { onClose } = setup();
    openZoom();

    fireEvent.keyDown(window, { key: "Escape" });

    expect(zoomView()).not.toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("holds the arrow keys while zoomed, so they do not change the picture underneath", () => {
    const { onIndex } = setup();
    openZoom();

    fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(onIndex).not.toHaveBeenCalled();
  });
});
