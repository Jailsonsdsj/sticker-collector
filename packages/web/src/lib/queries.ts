import type {
  AlbumDetail,
  AlbumQuery,
  AlbumSummary,
  AvailableWord,
  EffortReport,
  Epic,
  LocalDate,
  MomentumReport,
  Occurrence,
  Puzzle,
  PuzzleDetail,
  Task,
  VocabularyStats,
  Wallet,
  WeeklyOffers,
  WeekReport,
} from "@sticker-collector/shared";
import { useQuery } from "@tanstack/react-query";
import { api } from "./api";

/**
 * Query keys in one place, so an invalidation cannot miss a cache.
 *
 * `occurrencesAll` is the prefix every window shares — invalidating it refetches
 * whichever window is currently mounted, without the caller having to know the
 * dates it was built with.
 */
export const keys = {
  tasks: ["tasks"] as const,
  epics: ["epics"] as const,
  phrases: ["phrases"] as const,
  wallet: ["wallet"] as const,
  occurrencesAll: ["occurrences"] as const,
  occurrences: (from: LocalDate, to: LocalDate) => ["occurrences", from, to] as const,
  albumsAll: ["albums"] as const,
  albums: (query: AlbumQuery) => ["albums", query.status ?? "all", query.sort] as const,
  album: (id: string) => ["albums", "detail", id] as const,
  puzzlesAll: ["puzzles"] as const,
  offers: ["offers"] as const,
  vocabularyAll: ["vocabulary"] as const,
  availableWords: (count: number) => ["vocabulary", "available", count] as const,
  vocabularyStats: ["vocabulary", "stats"] as const,
  puzzle: (id: string) => ["puzzles", "detail", id] as const,
  momentum: ["reports", "momentum"] as const,
  day: (date: LocalDate) => ["reports", "day", date] as const,
  week: (weekStart: LocalDate) => ["reports", "week", weekStart] as const,
  effort: ["reports", "effort"] as const,
};

/**
 * Every puzzle, for the Albums tab's mixed listing.
 *
 * Unpaged, unlike albums: a puzzle is a deliberate, laborious thing to make and
 * nobody has forty of them. If that stops being true it wants the same paging
 * the album list already has.
 */
export function usePuzzles() {
  return useQuery({ queryKey: keys.puzzlesAll, queryFn: () => api<Puzzle[]>("/api/puzzles") });
}

export function usePuzzle(id: string | undefined) {
  return useQuery({
    queryKey: keys.puzzle(id ?? ""),
    queryFn: () => api<PuzzleDetail>(`/api/puzzles/${id}`),
    enabled: Boolean(id),
  });
}

export function useTasks() {
  return useQuery({ queryKey: keys.tasks, queryFn: () => api<Task[]>("/api/tasks") });
}

export function useEpics() {
  return useQuery({ queryKey: keys.epics, queryFn: () => api<Epic[]>("/api/epics") });
}

/**
 * This week's half-price unlocks. Reading it is what deals the week's draw, so
 * the shelf asks for it every time it shows prices.
 */
export function useOffers() {
  return useQuery({ queryKey: keys.offers, queryFn: () => api<WeeklyOffers>("/api/offers") });
}

/**
 * The next `count` words the bank will hand out, oldest first — one per
 * picture on the puzzle form, in picture order.
 */
export function useAvailableWords(count: number) {
  const n = Math.max(1, count);
  return useQuery({
    queryKey: keys.availableWords(n),
    queryFn: () => api<AvailableWord[]>(`/api/vocabulary/available?limit=${n}`),
  });
}

/** Available vs linked, for the Stats tab. */
export function useVocabularyStats() {
  return useQuery({
    queryKey: keys.vocabularyStats,
    queryFn: () => api<VocabularyStats>("/api/vocabulary/stats"),
  });
}

export function useWallet() {
  return useQuery({ queryKey: keys.wallet, queryFn: () => api<Wallet>("/api/wallet") });
}

export function useOccurrences(from: LocalDate, to: LocalDate) {
  return useQuery({
    queryKey: keys.occurrences(from, to),
    queryFn: () => api<Occurrence[]>(`/api/occurrences?from=${from}&to=${to}`),
  });
}

/**
 * The shelf. Filtering and sorting happen server-side so the list the screen
 * renders is the list the API decided on — completion, "almost there" and
 * affordability are all computed there, and recomputing any of them here would
 * be a second implementation to keep in step.
 */
export function useAlbums(query: AlbumQuery) {
  const params = new URLSearchParams({ sort: query.sort });
  if (query.status) params.set("status", query.status);

  return useQuery({
    queryKey: keys.albums(query),
    queryFn: () => api<AlbumSummary[]>(`/api/albums?${params}`),
  });
}

export function useAlbum(id: string) {
  return useQuery({
    queryKey: keys.album(id),
    queryFn: () => api<AlbumDetail>(`/api/albums/${id}`),
  });
}

/**
 * Momentum: streaks, perfect days, trailing rates, weekday shape and the
 * heatmap's per-day series — all from one tally, so they cannot disagree.
 */
export function useMomentum(enabled = true) {
  return useQuery({
    queryKey: keys.momentum,
    queryFn: () => api<MomentumReport>("/api/reports/momentum"),
    enabled,
  });
}

/**
 * A week's report — frozen on the server once Sunday 22:00 has passed, so it is
 * fetched once and never considered stale.
 */
export function useWeekReport(weekStart: LocalDate | null) {
  return useQuery({
    queryKey: keys.week(weekStart ?? ""),
    queryFn: () => api<WeekReport>(`/api/reports/week/${weekStart}`),
    enabled: weekStart !== null,
    staleTime: Number.POSITIVE_INFINITY,
  });
}

/**
 * Everything ticked ON a day, whatever run it belonged to — the daily review's
 * list. Not the occurrence window: that is keyed by the scheduled date, so it
 * misses a late run and an overdue one-off.
 */
export function useDoneOn(date: LocalDate | null, enabled = true) {
  return useQuery({
    queryKey: keys.day(date ?? ""),
    queryFn: () => api<Occurrence[]>(`/api/reports/day/${date}`),
    enabled: enabled && date !== null,
  });
}

/** Effort and collection: minutes invested, effort by epic, stickers, albums. */
export function useEffort() {
  return useQuery({
    queryKey: keys.effort,
    queryFn: () => api<EffortReport>("/api/reports/effort"),
  });
}
