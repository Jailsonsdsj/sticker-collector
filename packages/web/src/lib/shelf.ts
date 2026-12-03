import type { AlbumStatus, AlbumSummary, Puzzle } from "@sticker-collector/shared";
import { pieceCount } from "@sticker-collector/shared";

/**
 * The Albums tab holds two kinds of thing now, in one grid.
 *
 * One list rather than two sections, because the question the screen answers is
 * "what have I got" and splitting it in two makes the reader ask it twice. The
 * cost is this module: something has to reduce an album and a puzzle to the
 * handful of facts the shelf sorts and filters by.
 *
 * **The comparator is a copy of the server's**, deliberately. The album list
 * arrives already sorted by `GET /api/albums?sort=`, and mixing puzzles in
 * means re-sorting the whole thing here — so this has to agree with
 * `api/routes/albumList.ts` or the same album would move when a puzzle exists.
 * The tests pin the orderings that make them agree.
 */
export type ShelfSort = "status" | "title" | "progress" | "created";

/**
 * The tabs, which are **not** the statuses.
 *
 * They were the same list until `Collecting` had to hold finished collections
 * too, and one name meaning both "this tab" and "this status" is what made that
 * a type change rather than a line change. A tab is a question the user asks;
 * a status is a fact about one thing on the shelf.
 */
export type ShelfFilter = "collecting" | "locked" | "all" | "done";

/**
 * Which statuses each tab shows.
 *
 * `collecting` is deliberately two. A finished collection is still one you are
 * collecting — the work is the same work, and moving it out of sight the moment
 * the last sticker lands makes the shelf emptier the more you have done. `done`
 * is still there for when the finished ones are the question.
 *
 * The overlap is the point, not an oversight: an album can legitimately answer
 * two of these tabs.
 */
const SHOWS: Record<ShelfFilter, readonly AlbumStatus[]> = {
  collecting: ["in_progress", "completed"],
  locked: ["locked"],
  all: ["locked", "in_progress", "completed"],
  done: ["completed"],
};

/**
 * The status to ask the server for, or nothing when the tab spans more than one.
 *
 * `GET /api/albums?status=` takes a single value, so a tab covering two has to
 * fetch unfiltered and let `shelf` narrow it — which it does anyway, since the
 * puzzles arrive unfiltered regardless. Derived from `SHOWS` rather than
 * written out again: a second list is a second thing to keep in step.
 */
export function serverStatus(filter: ShelfFilter): AlbumStatus | undefined {
  const statuses = SHOWS[filter];
  return statuses.length === 1 ? statuses[0] : undefined;
}

export type ShelfItem =
  | { kind: "album"; id: string; album: AlbumSummary }
  | { kind: "puzzle"; id: string; puzzle: Puzzle };

/**
 * A puzzle's status in the album vocabulary.
 *
 * Finished, started, or not yet opened — the same three states the tabs
 * already filter by, so a puzzle answers the existing questions rather than
 * needing new ones.
 */
export function puzzleStatus(puzzle: Puzzle): AlbumStatus {
  if (puzzle.completedAt) return "completed";
  if (puzzle.unlockedAt) return "in_progress";
  return "locked";
}

/**
 * Which kind of thing to show, independent of status.
 *
 * `both` rather than a second `all`: the tabs already own that word for
 * statuses, and two controls on one screen both saying All is a screen that
 * has to be read twice.
 */
export type ShelfKind = "both" | "album" | "puzzle";

/**
 * Narrowing the shelf to one kind of thing.
 *
 * A separate axis from the tabs, not another tab. Status and kind are two
 * questions — "what am I part-way through" and "am I looking at albums or
 * puzzles" — and folding them into one row would make the answers to both
 * unavailable at once.
 */
export function ofKind(items: readonly ShelfItem[], kind: ShelfKind): ShelfItem[] {
  if (kind === "both") return [...items];
  return items.filter((item) => item.kind === kind);
}

/**
 * Narrowing the shelf to what matches a search.
 *
 * Composed with `shelf` rather than folded into it: the tab decides what is on
 * the shelf and the search decides what you can see of it, and keeping them
 * apart means each can be tested without setting up the other.
 *
 * **Title only**, the same rule the task search follows. A card shows its title
 * and nothing else, so matching a description would put tiles on screen with no
 * visible reason to be there.
 *
 * The search runs *inside* the current tab. It is a refinement of the view, not
 * an escape from it — searching on Locked and getting a finished album back
 * would make the selected tab a lie.
 */
export function matching(items: readonly ShelfItem[], query: string): ShelfItem[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [...items];

  return items.filter((item) => titleOf(item).toLowerCase().includes(needle));
}

/**
 * What the shelf's unlock confirmation is about.
 *
 * Both cards open the same dialog and then need different mutations, so the
 * kind travels with the two facts the dialog shows. Flattened here rather than
 * in the route: reducing an album and a puzzle to the facts they share is what
 * this module already exists to do.
 */
export type UnlockTarget = {
  kind: ShelfItem["kind"];
  id: string;
  title: string;
  /** What this unlock charges — the offer price when there is one. */
  unlockPrice: number;
  /** The sealed price, present only when an offer undercuts it. */
  regularPrice?: number;
};

/**
 * What the confirm dialog is about to spend. `offerPrice` is this week's half
 * price, or null; it replaces the price charged and keeps the sealed one beside
 * it, so the dialog can show both.
 */
export function unlockTarget(item: ShelfItem, offerPrice: number | null = null): UnlockTarget {
  const { title, unlockPrice } = item.kind === "album" ? item.album : item.puzzle;
  return offerPrice === null
    ? { kind: item.kind, id: item.id, title, unlockPrice }
    : { kind: item.kind, id: item.id, title, unlockPrice: offerPrice, regularPrice: unlockPrice };
}

function statusOf(item: ShelfItem): AlbumStatus {
  return item.kind === "album" ? item.album.status : puzzleStatus(item.puzzle);
}

function titleOf(item: ShelfItem): string {
  return item.kind === "album" ? item.album.title : item.puzzle.title;
}

function createdOf(item: ShelfItem): string {
  return item.kind === "album" ? item.album.createdAt : item.puzzle.createdAt;
}

/** When it was finished, or `""` — which sorts after every stamp, newest first. */
function completedOf(item: ShelfItem): string {
  return (item.kind === "album" ? item.album.completedAt : item.puzzle.completedAt) ?? "";
}

/** How full, 0–100. A puzzle's is its pieces; an album already carries one. */
function percentOf(item: ShelfItem): number {
  if (item.kind === "album") return item.album.percent;
  const total = pieceCount({ rows: item.puzzle.rows, cols: item.puzzle.cols });
  return total === 0 ? 0 : (item.puzzle.ownedCount / total) * 100;
}

/** Mirrors `STATUS_ORDER` in `api/routes/albumList.ts`. */
const STATUS_ORDER: Record<AlbumStatus, number> = { in_progress: 0, locked: 1, completed: 2 };

function comparator(sort: ShelfSort) {
  return (a: ShelfItem, b: ShelfItem): number => {
    switch (sort) {
      case "title":
        return titleOf(a).localeCompare(titleOf(b));
      case "progress":
        return (
          percentOf(b) - percentOf(a) ||
          completedOf(b).localeCompare(completedOf(a)) ||
          titleOf(a).localeCompare(titleOf(b))
        );
      case "created":
        return createdOf(b).localeCompare(createdOf(a));
      case "status":
        return (
          STATUS_ORDER[statusOf(a)] - STATUS_ORDER[statusOf(b)] ||
          // Finished things are all at 100%, so without this they fell back to
          // alphabetical. Most recently finished first; a no-op for anything
          // unfinished, whose stamp is empty on both sides.
          completedOf(b).localeCompare(completedOf(a)) ||
          percentOf(b) - percentOf(a) ||
          titleOf(a).localeCompare(titleOf(b))
        );
    }
  };
}

/**
 * The shelf: albums and puzzles, filtered and sorted together.
 *
 * `albums` arrives already filtered by the server — asking it for
 * `status=locked` returns only those — so only the puzzles need filtering here.
 * Passing the filter anyway keeps the two halves honest: a server that stopped
 * filtering would be caught by the same tests rather than by a user seeing a
 * completed album under the Locked tab.
 */
export function shelf(
  albums: readonly AlbumSummary[],
  puzzles: readonly Puzzle[],
  filter: ShelfFilter,
  sort: ShelfSort,
): ShelfItem[] {
  const items: ShelfItem[] = [
    ...albums.map((album): ShelfItem => ({ kind: "album", id: album.id, album })),
    ...puzzles.map((puzzle): ShelfItem => ({ kind: "puzzle", id: puzzle.id, puzzle })),
  ];

  return items.filter((item) => SHOWS[filter].includes(statusOf(item))).sort(comparator(sort));
}

/**
 * The sort a tab actually uses.
 *
 * On **Locked**, "status" orders nothing — every item there has the same
 * status, so it fell through to alphabetical. The Locked tab's default is
 * newest first instead: what was just made is what you are most likely
 * deciding whether to open. Every other tab keeps the sort it was given.
 */
export function effectiveSort(filter: ShelfFilter, sort: ShelfSort): ShelfSort {
  return filter === "locked" && sort === "status" ? "created" : sort;
}

/** The sorts a tab offers as chips. Locked drops Status, which means nothing there. */
export function sortsFor(filter: ShelfFilter, sorts: readonly ShelfSort[]): ShelfSort[] {
  return filter === "locked" ? sorts.filter((sort) => sort !== "status") : [...sorts];
}

/**
 * Lifts this week's offers to the top, keeping the sort inside both halves.
 *
 * A stable partition, not a comparator key: the offers stay in the order the
 * chosen sort put them, and so does everything below. Applied **before**
 * paging, so a deal is always on page 1 rather than wherever its title or date
 * would have landed it.
 */
export function offersFirst(
  items: readonly ShelfItem[],
  onOffer: (item: ShelfItem) => boolean,
): ShelfItem[] {
  return [...items.filter(onOffer), ...items.filter((item) => !onOffer(item))];
}
