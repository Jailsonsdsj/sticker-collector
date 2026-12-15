import type {
  CompleteOccurrence,
  CreateAlbumInput,
  CreateEpicInput,
  CreatePuzzleInput,
  CreateTaskInput,
  DeleteEpic,
  Epic,
  FillWordsResult,
  ImportVocabularyResult,
  PullResult,
  PurchaseResult,
  Puzzle,
  PuzzlePurchase,
  SaleResult,
  SealedAlbum,
  Subtask,
  Task,
  UnlockPiecesInput,
  UpdateEpic,
  UpdatePuzzleInput,
  UpdateTask,
  Vocabulary,
} from "@sticker-collector/shared";
import { VOCABULARY_IMPORT_MAX_ROWS } from "@sticker-collector/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "./api";
import { keys } from "./queries";
import { playSound } from "./sounds";
import { today } from "./timezone";

/**
 * Capture must never cost a form (prd/02-tasks.md §Enhancements).
 *
 * The server owns what a quick-add *is* — undated one-off, default effort, no
 * epic — so this sends a title and nothing else. Every submission carries a
 * fresh idempotency key: a retry of one submission cannot create a second task,
 * while two deliberate submissions still create two.
 */
export function useQuickAdd() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (title: string) =>
      api<Task>("/api/tasks/quick-add", {
        method: "POST",
        body: { title },
        idempotencyKey: crypto.randomUUID(),
      }),
    onSuccess: () => {
      // The new task lands in the Backlog, so the task list changes; the
      // occurrence window and the wallet do not, but invalidating them keeps
      // one rule — "a mutation refreshes the loop" — instead of three.
      for (const key of [keys.tasks, keys.occurrencesAll, keys.wallet]) {
        queryClient.invalidateQueries({ queryKey: key });
      }
    },
  });
}

/** The full form's create. Same invalidation set as quick-add — one rule. */
export function useCreateTask() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (payload: CreateTaskInput) =>
      api<Task>("/api/tasks", {
        method: "POST",
        body: payload,
        idempotencyKey: crypto.randomUUID(),
      }),
    onSuccess: () => {
      for (const key of [keys.tasks, keys.occurrencesAll, keys.wallet]) {
        queryClient.invalidateQueries({ queryKey: key });
      }
    },
  });
}

/** Fires when the undo window closes — see lib/completionQueue.tsx. */
export function useCompleteOccurrence() {
  return useOccurrenceMutation("/api/occurrences/complete");
}

/**
 * Re-opening a closed day. There is no undo window here: this IS the correction
 * path the spec leaves once the window has passed, and T-05 reverses the coins
 * with a negative ledger entry rather than deleting one.
 */
export function useUncompleteOccurrence() {
  return useOccurrenceMutation("/api/occurrences/uncomplete");
}

function useOccurrenceMutation(path: string) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (ref: CompleteOccurrence) =>
      api<unknown>(path, { method: "POST", body: ref, idempotencyKey: crypto.randomUUID() }),
    onSuccess: () => {
      for (const key of [keys.tasks, keys.occurrencesAll, keys.wallet]) {
        queryClient.invalidateQueries({ queryKey: key });
      }
    },
  });
}

/**
 * Ticking one step.
 *
 * Optimistic, because a checkbox that waits for a round trip before it moves is
 * a checkbox people tap twice. Nothing is paid for here — the task is what
 * earns, and a step earns nothing — so there is no undo window to respect and
 * nothing to protect but the tick itself.
 *
 * `on` is **the day the sheet is about** — a missed routine's own day, since
 * that run is closed against its own steps and a tick stamped today could never
 * unblock it. Omitted, the server stamps its own today from `user.timezone`,
 * and either way the server decides: it holds a named day to the same rules as
 * closing that day. The optimistic value is replaced by its answer on settle.
 */
export function useToggleSubtask() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({
      taskId,
      subtaskId,
      done,
      on,
    }: {
      taskId: string;
      subtaskId: string;
      done: boolean;
      on?: string;
    }) =>
      api<{ subtasks: Subtask[] }>(`/api/tasks/${taskId}/subtasks/${subtaskId}`, {
        method: "PATCH",
        body: { done, on },
        idempotencyKey: crypto.randomUUID(),
      }),

    onMutate: async ({ taskId, subtaskId, done, on }) => {
      await queryClient.cancelQueries({ queryKey: keys.tasks });
      const previous = queryClient.getQueryData<Task[]>(keys.tasks);
      const doneOn = done ? (on ?? today()) : null;

      queryClient.setQueryData<Task[]>(keys.tasks, (old) =>
        old?.map((task) =>
          task.id === taskId
            ? {
                ...task,
                subtasks: task.subtasks.map((step) =>
                  step.id === subtaskId ? { ...step, doneOn } : step,
                ),
              }
            : task,
        ),
      );
      return { previous };
    },

    onError: (_error, _variables, context) => {
      if (context?.previous) queryClient.setQueryData(keys.tasks, context.previous);
    },

    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: keys.tasks });
    },
  });
}

/**
 * Editing a task. Used by the weekly grid, where a cell has to feel instant.
 *
 * Optimistic with rollback — the right pattern here, unlike completion: this is
 * an edit, not a payment, so there is nothing to undo and no coins to protect.
 * Without the rollback the grid would keep showing a day the server rejected.
 */
export function useUpdateTask() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: UpdateTask }) =>
      api<Task>(`/api/tasks/${id}`, {
        method: "PATCH",
        body: patch,
        idempotencyKey: crypto.randomUUID(),
      }),

    onMutate: async ({ id, patch }) => {
      // Stop an in-flight refetch from landing on top of the optimistic value.
      await queryClient.cancelQueries({ queryKey: keys.tasks });
      const previous = queryClient.getQueryData<Task[]>(keys.tasks);
      queryClient.setQueryData<Task[]>(keys.tasks, (old) =>
        old?.map((task) => {
          if (task.id !== id) return task;
          // `subtasks` is deliberately NOT merged optimistically. The patch
          // carries titles and the ids of the steps that already exist; the
          // server assigns new steps their ids and carries each tick over, and
          // `onSettled` refetches and brings the real rows.
          const { subtasks: _replaced, ...rest } = patch;
          return { ...task, ...rest };
        }),
      );
      return { previous };
    },

    onError: (_error, _variables, context) => {
      if (context?.previous) queryClient.setQueryData(keys.tasks, context.previous);
    },

    onSettled: () => {
      // The mask changes which days generate, so the window is stale either way.
      for (const key of [keys.tasks, keys.occurrencesAll]) {
        queryClient.invalidateQueries({ queryKey: key });
      }
    },
  });
}

export function useCreateEpic() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateEpicInput) =>
      api<Epic>("/api/epics", { method: "POST", body, idempotencyKey: crypto.randomUUID() }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: keys.epics }),
  });
}

export function useUpdateEpic() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: UpdateEpic }) =>
      api<Epic>(`/api/epics/${id}`, {
        method: "PATCH",
        body: patch,
        idempotencyKey: crypto.randomUUID(),
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: keys.epics }),
  });
}

/**
 * Deleting an epic always touches its tasks — `cascade` soft-deletes them,
 * `unlink` just clears their `epic_id` — so the task list and the occurrence
 * window are stale either way, not only the epic list.
 */
export function useDeleteEpic() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, mode }: { id: string } & DeleteEpic) =>
      api<unknown>(`/api/epics/${id}?mode=${mode}`, {
        method: "DELETE",
        idempotencyKey: crypto.randomUUID(),
      }),
    onSuccess: () => {
      for (const key of [keys.epics, keys.tasks, keys.occurrencesAll]) {
        queryClient.invalidateQueries({ queryKey: key });
      }
    },
  });
}

/** Soft delete. The task stops generating; its occurrences and the coins they
 *  paid survive (T-03). */
export function useDeleteTask() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      api<unknown>(`/api/tasks/${id}`, {
        method: "DELETE",
        idempotencyKey: crypto.randomUUID(),
      }),
    onSuccess: () => {
      for (const key of [keys.tasks, keys.occurrencesAll, keys.epics]) {
        queryClient.invalidateQueries({ queryKey: key });
      }
    },
  });
}

/**
 * The bulk actions (prd/02-tasks.md §CRUD: "select multiple tasks and then
 * duplicate or delete them").
 *
 * Duplicating copies definitions only — occurrences are history, so a copy has
 * none. Deleting is soft, so the originals' occurrences and the coins they paid
 * survive (T-03).
 */
function useBulkTaskAction(path: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (ids: string[]) =>
      api<unknown>(path, { method: "POST", body: { ids }, idempotencyKey: crypto.randomUUID() }),
    onSuccess: () => {
      for (const key of [keys.tasks, keys.occurrencesAll, keys.epics]) {
        queryClient.invalidateQueries({ queryKey: key });
      }
    },
  });
}

export const useBulkDeleteTasks = () => useBulkTaskAction("/api/tasks/bulk-delete");
export const useBulkDuplicateTasks = () => useBulkTaskAction("/api/tasks/bulk-duplicate");

/**
 * Unlocking an album spends coins, so both caches move: the listing (status,
 * affordability of every *other* album) and the wallet. Missing the wallet
 * would leave a balance on screen that the next purchase silently contradicts.
 */
/**
 * What an unlock sends: the item, and the price the user agreed to.
 *
 * The price goes to the server so a weekly offer that ends between the confirm
 * dialog opening and the tap landing is refused (409) rather than charged at
 * the new price. Either way the offer is re-read afterwards, so the shelf shows
 * whatever is true now.
 */
export interface UnlockRequest {
  id: string;
  price: number;
}

export function useUnlockAlbum() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, price }: UnlockRequest) =>
      api<PurchaseResult>(`/api/albums/${id}/unlock`, {
        method: "POST",
        body: { price },
        idempotencyKey: crypto.randomUUID(),
      }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: keys.albumsAll });
      void client.invalidateQueries({ queryKey: keys.wallet });
    },
    onSettled: () => {
      void client.invalidateQueries({ queryKey: keys.offers });
    },
  });
}

/**
 * Seals an album. One POST carries the whole arrangement — the sticker rows are
 * insert-only, so there is no second request that could add the rest.
 */
export function useCreateAlbum() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (payload: CreateAlbumInput) =>
      api<SealedAlbum>("/api/albums", {
        method: "POST",
        body: payload,
        idempotencyKey: crypto.randomUUID(),
      }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: keys.albumsAll });
    },
  });
}

/**
 * Buys a sticker outright — the user's protection against bad luck, and the
 * only way to reach a tier with zero odds.
 *
 * Three caches move: this album's grid, the listing (its completion and every
 * other album's affordability) and the wallet.
 */
export function useBuySticker(albumId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (stickerId: string) =>
      api<PurchaseResult>(`/api/albums/${albumId}/stickers/${stickerId}/buy`, {
        method: "POST",
        idempotencyKey: crypto.randomUUID(),
      }),
    onSuccess: () => {
      // Buying names the sticker you do not own, so this is always a new one.
      playSound("sticker");
      void client.invalidateQueries({ queryKey: keys.album(albumId) });
      void client.invalidateQueries({ queryKey: keys.albumsAll });
      void client.invalidateQueries({ queryKey: keys.wallet });
    },
  });
}

/**
 * Rolls for a random sticker. Costs the album's random price whatever comes
 * back — including a duplicate, which is the price of gambling.
 */
export function usePullSticker(albumId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () =>
      api<PullResult>(`/api/albums/${albumId}/pull`, {
        method: "POST",
        idempotencyKey: crypto.randomUUID(),
      }),
    onSuccess: (result) => {
      // A duplicate is not a new sticker. The sound marks the shelf growing,
      // and playing it for a copy you already had would be the app celebrating
      // the outcome the user was hoping to avoid.
      if (!result.duplicate) playSound("sticker");
      void client.invalidateQueries({ queryKey: keys.album(albumId) });
      void client.invalidateQueries({ queryKey: keys.albumsAll });
      void client.invalidateQueries({ queryKey: keys.wallet });
    },
  });
}

/** Sells a spare copy for half the album's random price, floored. */
export function useSellDuplicate(albumId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (stickerId: string) =>
      api<SaleResult>(`/api/stickers/${stickerId}/sell`, {
        method: "POST",
        idempotencyKey: crypto.randomUUID(),
      }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: keys.album(albumId) });
      void client.invalidateQueries({ queryKey: keys.wallet });
    },
  });
}

/**
 * Deletes an album. Soft on the server — the ledger rows it is foreign-keyed to
 * are append-only and must survive — but from here it is simply gone.
 */
export function useDeleteAlbum() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (albumId: string) =>
      api<{ deleted: string }>(`/api/albums/${albumId}`, {
        method: "DELETE",
        idempotencyKey: crypto.randomUUID(),
      }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: keys.albumsAll });
    },
  });
}

/**
 * Creating a puzzle seals it. There is no edit, only delete — `puzzle_frozen`
 * refuses every change to the grid and the prices from this moment on.
 */
export function useCreatePuzzle() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (payload: CreatePuzzleInput) =>
      api<Puzzle>("/api/puzzles", {
        method: "POST",
        body: payload,
        idempotencyKey: crypto.randomUUID(),
      }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: keys.puzzlesAll });
    },
    // Success or a refused word: either way the bank has moved.
    onSettled: () => {
      void client.invalidateQueries({ queryKey: keys.vocabularyAll });
    },
  });
}

/**
 * Imports words into the bank, 200 at a time.
 *
 * The file is parsed in the browser; the Worker takes at most 200 entries a
 * call. Chunks go one after another and the totals add up, so a 1,000-word
 * file is five requests and one answer. A chunk that fails stops the rest and
 * throws — the words already imported stay, and importing the file again
 * skips them as duplicates, so a retry is safe.
 */
export function useImportVocabulary() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (words: Vocabulary[]): Promise<ImportVocabularyResult> => {
      const total: ImportVocabularyResult = { imported: 0, duplicates: 0 };
      for (let i = 0; i < words.length; i += VOCABULARY_IMPORT_MAX_ROWS) {
        const part = await api<ImportVocabularyResult>("/api/vocabulary/import", {
          method: "POST",
          body: { words: words.slice(i, i + VOCABULARY_IMPORT_MAX_ROWS) },
          idempotencyKey: crypto.randomUUID(),
        });
        total.imported += part.imported;
        total.duplicates += part.duplicates;
      }
      return total;
    },
    onSettled: () => {
      void client.invalidateQueries({ queryKey: keys.vocabularyAll });
    },
  });
}

/**
 * Gives a bank word to every puzzle without one, oldest first.
 *
 * Invalidates the puzzles as well as the bank: the board, the shelf and the
 * carousel all read the word from the puzzle, not from the bank.
 */
export function useFillWordless() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () =>
      api<FillWordsResult>("/api/vocabulary/fill", {
        method: "POST",
        idempotencyKey: crypto.randomUUID(),
      }),
    onSettled: () => {
      void client.invalidateQueries({ queryKey: keys.vocabularyAll });
      void client.invalidateQueries({ queryKey: keys.puzzlesAll });
    },
  });
}

/**
 * The gamble: one random locked piece, at the puzzle's own price.
 *
 * The Worker picks. A client that chose its own index would be buying a named
 * piece at the random price.
 */
export function usePullPiece(id: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () =>
      api<PuzzlePurchase>(`/api/puzzles/${id}/pieces/random`, {
        method: "POST",
        idempotencyKey: crypto.randomUUID(),
      }),
    onSuccess: () => {
      // A random pull draws from the locked pieces only, so it is always a
      // piece you did not have — no duplicate case to exclude, unlike stickers.
      playSound("piece");
      void client.invalidateQueries({ queryKey: keys.puzzle(id) });
      void client.invalidateQueries({ queryKey: keys.puzzlesAll });
      void client.invalidateQueries({ queryKey: keys.wallet });
    },
  });
}

/**
 * Editing a puzzle's words and prices.
 *
 * The grid and the picture are not here and never will be: every owned piece is
 * an index into that grid, and `puzzle_frozen` refuses to move it.
 *
 * Both lists are invalidated, and the board's own query too — the shelf shows
 * the price on a locked card and the board shows it on its buttons, so a rename
 * that only reached one of them would have the two disagreeing on screen.
 */
export function useUpdatePuzzle() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: UpdatePuzzleInput }) =>
      api<Puzzle>(`/api/puzzles/${id}`, {
        method: "PATCH",
        body: patch,
        idempotencyKey: crypto.randomUUID(),
      }),
    onSuccess: (_updated, { id }) => {
      void client.invalidateQueries({ queryKey: keys.puzzlesAll });
      void client.invalidateQueries({ queryKey: keys.puzzle(id) });
    },
  });
}

/** Soft, like an album's: the coins spent inside it stay spent. */
export function useDeletePuzzle() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      api<{ deleted: number }>(`/api/puzzles/${id}`, {
        method: "DELETE",
        idempotencyKey: crypto.randomUUID(),
      }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: keys.puzzlesAll });
    },
  });
}

/** Opens the puzzle. No piece can be bought inside a locked one. */
export function useUnlockPuzzle() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, price }: UnlockRequest) =>
      api<PuzzlePurchase>(`/api/puzzles/${id}/unlock`, {
        method: "POST",
        body: { price },
        idempotencyKey: crypto.randomUUID(),
      }),
    onSuccess: (result) => {
      void client.invalidateQueries({ queryKey: keys.puzzle(result.puzzleId) });
      void client.invalidateQueries({ queryKey: keys.puzzlesAll });
      void client.invalidateQueries({ queryKey: keys.wallet });
    },
    // See `UnlockRequest`: a refused price means the offer moved.
    onSettled: () => {
      void client.invalidateQueries({ queryKey: keys.offers });
    },
  });
}

/**
 * Buys a selection as one payment.
 *
 * The whole selection or none of it — that is the Worker's guarantee, not this
 * one's. What matters here is that the wallet and the board are both refetched
 * afterwards: the balance moved and so did the picture.
 */
export function useUnlockPieces(id: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: UnlockPiecesInput) =>
      api<PuzzlePurchase>(`/api/puzzles/${id}/pieces`, {
        method: "POST",
        body,
        idempotencyKey: crypto.randomUUID(),
      }),
    onSuccess: (result) => {
      // Once for the purchase, however many pieces it bought — sixty tones
      // fired together is not sixty rewards, it is a noise.
      if (result.pieces.length > 0) playSound("piece");
      void client.invalidateQueries({ queryKey: keys.puzzle(id) });
      void client.invalidateQueries({ queryKey: keys.puzzlesAll });
      void client.invalidateQueries({ queryKey: keys.wallet });
    },
  });
}
