import { PIECE_PRESETS, type PiecePreset } from "@sticker-collector/shared";
import { useReducer, useRef, useState } from "react";
import { useBlocker, useNavigate } from "react-router";
import { DiscardDraftDialog } from "../components/DiscardDraftDialog";
import { AppHeader } from "../components/layout";
import { PuzzlePictures } from "../components/PuzzlePictures";
import { Button, Chip, Coin, Field, Input, Textarea } from "../components/ui";
import { WordAssignment } from "../components/WordAssignment";
import { ApiError } from "../lib/api";
import { useCreatePuzzle } from "../lib/mutations";
import {
  draftGrid,
  initialDraft,
  isBatch,
  isPristine,
  isSealable,
  reduce,
  toPayloads,
  totalCost,
  validate,
} from "../lib/puzzleDraft";
import { useAvailableWords } from "../lib/queries";

/** How many bank words the form previews — the server's own cap. */
const WORD_PREVIEW = 50;

/**
 * Creating a puzzle.
 *
 * One screen, not a wizard. An album needs four steps because it holds a set of
 * stickers with per-tier prices and odds; a puzzle is one picture, two prices
 * and a count, and spreading six fields across four tabs would be ceremony.
 *
 * Sealed on submit, like an album and for the same reason: `puzzle_frozen`
 * refuses every change to the grid and the prices afterwards. The screen says
 * so before the button, because "there is no edit" is the kind of thing a
 * person should read before rather than discover after.
 *
 * **Several pictures make several puzzles**, one each, named after their files
 * and sharing every other setting. They are created one request at a time with
 * the existing endpoint; each one that lands leaves the draft at once, so a
 * failure part-way keeps only the pictures still to make and a retry can never
 * make the same puzzle twice.
 */
export function PuzzleNew() {
  const navigate = useNavigate();
  const [draft, dispatch] = useReducer(reduce, initialDraft);
  const [failure, setFailure] = useState<string | null>(null);
  const create = useCreatePuzzle();
  // Sealing navigates too, and must not be asked whether to discard the puzzle
  // it just made. A ref, not state: the blocker reads it at navigation time and
  // a re-render would arrive too late.
  const leaving = useRef(false);

  const [creating, setCreating] = useState(false);
  const grid = draftGrid(draft);
  const batch = isBatch(draft);
  const count = draft.pictures.length;
  // One bank word per picture, in picture order: picture i gets words[i].
  // Asked for a fixed 50 (the server's cap), not for `count`: a count in the
  // key would refetch on every picture added and flash "Finding a word…".
  const bank = useAvailableWords(Math.max(WORD_PREVIEW, count));
  const words = bank.data ?? [];
  const problem = bank.isPending ? null : validate(draft, words.length);

  const blocker = useBlocker(() => !leaving.current && !isPristine(draft));

  async function seal() {
    if (bank.isPending) return;
    const payloads = toPayloads(draft, words);
    if (!payloads || creating) return;

    setFailure(null);
    setCreating(true);
    let made = 0;
    let lastId = "";
    try {
      for (const payload of payloads) {
        lastId = (await create.mutateAsync(payload)).id;
        made += 1;
      }
    } catch (error) {
      // Stay put: the images are uploaded and the prices are typed, and
      // closing would cost both. Only what is still to make stays listed.
      dispatch({ kind: "created", count: made });
      // 409: the bank moved under the form — a word was taken, or words were
      // imported while one was typed. The bank is re-read either way, so the
      // form already shows the truth when this message is read.
      const bankMoved = error instanceof ApiError && error.status === 409;
      setFailure(
        bankMoved
          ? "Your word bank changed while you were filling this in. Check the words and try again."
          : made > 0
            ? `Created ${made} of ${payloads.length}. The rest could not be created. Try again.`
            : `Could not create the ${payloads.length > 1 ? "puzzles" : "puzzle"}. Try again.`,
      );
      return;
    } finally {
      setCreating(false);
    }

    leaving.current = true;
    // One puzzle: straight to its board, since the first question after making
    // one is what it looks like cut up. A batch: back to the shelf, where all
    // of them are.
    void navigate(payloads.length === 1 ? `/puzzles/${lastId}` : "/albums");
  }

  return (
    <>
      <AppHeader title="New puzzle" />

      <div className="flex flex-col gap-5">
        {/* A batch names each puzzle beside its own picture instead. */}
        {!batch && (
          <Input
            id="puzzle-title"
            label="Title"
            required
            placeholder="What is the picture?"
            value={draft.title}
            onChange={(e) => dispatch({ kind: "title", value: e.target.value })}
          />
        )}
        <Textarea
          id="puzzle-description"
          label="Description"
          hint={batch ? "shared by every puzzle" : undefined}
          rows={3}
          placeholder="Where it is from, why it matters…"
          value={draft.description}
          onChange={(e) => dispatch({ kind: "description", value: e.target.value })}
        />

        {/* A batch gives each picture its own word, beside its own title. */}
        {!batch && (
          <Field label="Vocabulary" hint="required — shown when the puzzle is complete">
            <WordAssignment
              idPrefix="puzzle-vocab"
              word={words[0] ?? null}
              loading={bank.isPending}
              manual={draft.vocabulary}
              disabled={creating}
              onManual={(value) => dispatch({ kind: "vocabulary", value })}
            />
          </Field>
        )}

        <PuzzlePictures
          draft={draft}
          dispatch={dispatch}
          disabled={creating}
          words={words}
          wordsLoading={bank.isPending}
        />

        <Field
          label="Pieces"
          hint={batch ? "each picture is cut to its own shape" : `cut ${grid.rows} × ${grid.cols}`}
        >
          <div className="flex flex-wrap gap-2">
            {PIECE_PRESETS.map((count) => (
              <Chip
                key={count}
                tone="violet"
                shape="rounded"
                selected={draft.pieces === count}
                onClick={() => dispatch({ kind: "pieces", value: count as PiecePreset })}
              >
                {count}
              </Chip>
            ))}
          </div>
        </Field>

        <div className="flex gap-3">
          <Input
            id="puzzle-unlock-price"
            type="number"
            tone="numeric"
            label="Unlock price"
            hint="to open it"
            className="flex-1"
            value={draft.unlockPrice}
            onChange={(e) => dispatch({ kind: "unlockPrice", value: e.target.value })}
          />
          <Input
            id="puzzle-piece-price"
            type="number"
            tone="numeric"
            label="Piece price"
            hint="each"
            className="flex-1"
            value={draft.piecePrice}
            onChange={(e) => dispatch({ kind: "piecePrice", value: e.target.value })}
          />
        </div>

        <Input
          id="puzzle-random-price"
          type="number"
          tone="numeric"
          label="Random piece"
          hint="optional — leave empty for no gamble"
          value={draft.randomPrice}
          onChange={(e) => dispatch({ kind: "randomPrice", value: e.target.value })}
        />

        {/* Two small numbers multiply into a large one: 144 pieces at 10 coins
            is a fortnight of tasks. Worth knowing while the prices can still
            be changed. */}
        <p className="flex items-center gap-1 font-body text-sm text-ink-secondary">
          {batch ? "Finishing each costs" : "Finishing it costs"}
          <Coin size="xs" />
          <span className="font-numeric font-bold text-coin">{totalCost(draft)}</span>
          {batch ? `— ${totalCost(draft) * count} for all ${count}.` : "in all."}
        </p>

        <Field label="Locked pieces" hint="optional">
          <label className="flex items-start gap-3">
            <input
              type="checkbox"
              checked={draft.hideLocked}
              onChange={(e) => dispatch({ kind: "hideLocked", value: e.target.checked })}
              className="mt-1 size-5 shrink-0"
            />
            <span className="font-body text-sm text-ink-secondary">
              Hide them completely. Off, a locked piece shows its own part of the picture in black
              and white — on, it shows nothing at all until you buy it.
            </span>
          </label>
        </Field>

        {(problem || failure) && (
          <p role="alert" className="font-body text-sm text-prio-high-fg">
            {failure ?? problem}
          </p>
        )}

        <p className="font-body text-sm text-ink-dim">
          A puzzle is sealed when you make it: the picture, the cut and both prices are fixed from
          then on. You can delete it, but never edit it.
        </p>

        <Button
          tone="lime"
          block
          disabled={bank.isPending || !isSealable(draft, words.length) || creating}
          loading={creating}
          onClick={seal}
        >
          {batch ? `Create ${count} puzzles` : "Create puzzle"}
        </Button>
      </div>

      <DiscardDraftDialog
        open={blocker.state === "blocked"}
        onKeep={() => blocker.reset?.()}
        onDiscard={() => blocker.proceed?.()}
      />
    </>
  );
}
