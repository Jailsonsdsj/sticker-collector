import type { Puzzle } from "@sticker-collector/shared";

/**
 * The order of the vocabulary carousel, chosen in Settings.
 *
 * Only finished puzzles are in the carousel, so "unlocked" here means when the
 * picture was **completed** — that is the moment it became something to look
 * at. `random` is drawn fresh every time the carousel opens.
 *
 * Kept on the device, like the app icon and the sounds: it is how this screen
 * likes to browse, not a fact about the account, and it has no place in a
 * backup.
 */
export const CAROUSEL_ORDERS = ["latest", "earliest", "random"] as const;
export type CarouselOrder = (typeof CAROUSEL_ORDERS)[number];

export const CAROUSEL_ORDER_LABEL: Record<CarouselOrder, string> = {
  latest: "Last unlocked",
  earliest: "First unlocked",
  random: "Random",
};

const STORAGE_KEY = "sc_carousel_order";

export function loadCarouselOrder(): CarouselOrder {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    return CAROUSEL_ORDERS.includes(stored as CarouselOrder) ? (stored as CarouselOrder) : "latest";
  } catch {
    // Private mode, a locked-down webview: the default, never an exception.
    return "latest";
  }
}

export function saveCarouselOrder(order: CarouselOrder): void {
  try {
    localStorage.setItem(STORAGE_KEY, order);
  } catch {
    // Not remembered on this device. The choice still applies until reload.
  }
}

/** Which puzzles the carousel holds: finished ones, and nothing else. */
export function carouselPuzzles(puzzles: readonly Puzzle[]): Puzzle[] {
  return puzzles.filter((p) => p.completedAt !== null);
}

/**
 * Finished puzzles, in the chosen order.
 *
 * Ties on the completion instant break on id, so two puzzles finished in the
 * same millisecond do not swap places between one opening and the next.
 * `random` is injectable so a test can pin the draw.
 */
export function orderForCarousel(
  puzzles: readonly Puzzle[],
  order: CarouselOrder,
  random: () => number = Math.random,
): Puzzle[] {
  const done = carouselPuzzles(puzzles).sort(
    (a, b) => (a.completedAt ?? "").localeCompare(b.completedAt ?? "") || a.id.localeCompare(b.id),
  );
  if (order === "earliest") return done;
  if (order === "latest") return done.reverse();

  // Fisher–Yates: every order equally likely, which a sort on a random key is not.
  for (let i = done.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [done[i], done[j]] = [done[j] as Puzzle, done[i] as Puzzle];
  }
  return done;
}
