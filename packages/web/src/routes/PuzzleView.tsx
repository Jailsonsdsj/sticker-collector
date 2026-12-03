import {
  isVocabularyEmpty,
  MAX_PIECES_PER_UNLOCK,
  pieceCount,
  puzzleSpend,
} from "@sticker-collector/shared";
import { useEffect, useRef, useState } from "react";
import { useParams } from "react-router";
import { AppHeader } from "../components/layout";
import { OfferBadge } from "../components/OfferTag";
import { PuzzleBoard } from "../components/PuzzleBoard";
import { PuzzleInfoDialog } from "../components/PuzzleInfoDialog";
import { Celebration } from "../components/reveal/Celebration";
import { Button, Coin, ErrorState, ProgressBar, Skeleton } from "../components/ui";
import { VocabularyCard } from "../components/VocabularyCard";
import { usePullPiece, useUnlockPieces, useUnlockPuzzle } from "../lib/mutations";
import { offerLookup } from "../lib/offers";
import { LANDING_FLOURISH_MS, playPieceLanding } from "../lib/placement";
import { useOffers, usePuzzle, useWallet } from "../lib/queries";

/**
 * One puzzle, as a board.
 *
 * The picture fills the screen and everything else gets out of its way: the
 * bar at the bottom is pinned rather than scrolled to, because at 4× zoom the
 * thing you want after finding a piece is the button, and hunting for it means
 * losing the place you just found.
 *
 * **The price is on the bar, never on a piece.** A number printed 144 times is
 * noise, and it is the same number every time.
 */
export function PuzzleView() {
  const { id } = useParams();
  const puzzle = usePuzzle(id);
  const [showing, setShowing] = useState(false);
  const wallet = useWallet();
  const offers = useOffers();
  const unlock = useUnlockPuzzle();
  const buy = useUnlockPieces(id ?? "");
  const pull = usePullPiece(id ?? "");
  const [picked, setPicked] = useState<ReadonlySet<number>>(new Set());
  // Bumped to put the picture back where it opened. A counter rather than a
  // boolean: pressing reset twice in a row has to work the second time.
  const [resetToken, setResetToken] = useState(0);
  const [failure, setFailure] = useState<string | null>(null);
  const [celebrating, setCelebrating] = useState(false);
  const wordRef = useRef<HTMLDivElement>(null);

  /**
   * Fire on the TRANSITION into complete, never on arrival.
   *
   * The same shape the album uses, for the same reason: opening a puzzle you
   * finished last week should not throw confetti at you every time. The first
   * observed state seeds the ref instead of triggering, so only a completion
   * that happens while you are watching counts.
   *
   * Read from the board rather than from a purchase result, so it covers every
   * way the last hole can be filled — a bought piece, a gamble, or a refetch
   * that arrives after one.
   */
  const wasComplete = useRef<boolean | null>(null);
  useEffect(() => {
    const data = puzzle.data;
    if (data === undefined) return;
    const complete = data.completedAt !== null;

    if (wasComplete.current === null) {
      wasComplete.current = complete;
      return;
    }
    if (!complete || wasComplete.current) {
      wasComplete.current = complete;
      return;
    }
    wasComplete.current = complete;

    // After the last piece has been seen landing, not over the top of it. The
    // flourish on the final piece IS the moment; covering it with an overlay
    // the same frame it starts throws away the thing being celebrated.
    const timer = window.setTimeout(() => setCelebrating(true), LANDING_FLOURISH_MS);
    return () => window.clearTimeout(timer);
  }, [puzzle.data]);

  if (puzzle.isLoading) {
    return (
      <>
        <AppHeader title="Puzzle" />
        <Skeleton variant="block" />
      </>
    );
  }

  if (puzzle.isError || !puzzle.data) {
    return (
      <>
        <AppHeader title="Puzzle" />
        <ErrorState error={puzzle.error} onRetry={() => void puzzle.refetch()} />
      </>
    );
  }

  const board = puzzle.data;
  const grid = { rows: board.rows, cols: board.cols };
  const total = pieceCount(grid);
  const owned = new Set(board.ownedPieces);
  const done = board.completedAt !== null;
  const open = board.unlockedAt !== null;

  // What it has cost and what finishing costs, in coins — the dialog turns
  // them into time, because one coin is one minute.
  const spend = puzzleSpend({
    unlockPrice: board.unlockPrice,
    piecePrice: board.piecePrice,
    pieces: total,
    owned: owned.size,
    unlocked: open,
  });

  const cost = board.piecePrice * picked.size;
  const balance = wallet.data?.balance ?? 0;
  // The same weekly offer the shelf shows: opening it from here costs the same.
  const offerPrice = offerLookup(offers.data)("puzzle", board.id);
  const openPrice = offerPrice ?? board.unlockPrice;
  /**
   * What the one Unlock button buys: the picked pieces, or — with nothing
   * picked — a random one, when the author priced a gamble. Null when neither
   * applies, and the button waits for a pick.
   */
  const gambling = picked.size === 0 && board.randomPrice > 0;
  const price = picked.size > 0 ? cost : gambling ? board.randomPrice : null;
  const affordable = price !== null && price <= balance;
  const buying = buy.isPending || pull.isPending;
  // Capped because the purchase is one batch — one payment and one insert per
  // piece — and that batch is the only all-or-nothing D1 offers.
  const full = picked.size >= MAX_PIECES_PER_UNLOCK;

  const toggle = (index: number) => {
    setFailure(null);
    setPicked((current) => {
      const next = new Set(current);
      if (next.has(index)) next.delete(index);
      else if (next.size < MAX_PIECES_PER_UNLOCK) next.add(index);
      return next;
    });
  };

  async function gamble() {
    if (pull.isPending) return;
    setFailure(null);
    try {
      const result = await pull.mutateAsync();
      const [landed] = result.pieces;
      // On the next frame, not this one: the tile only becomes an owned piece
      // once the refetched board has rendered, and animating the locked one
      // would drop a grey square into place and then swap it for the picture.
      if (landed !== undefined) {
        requestAnimationFrame(() => {
          requestAnimationFrame(() => playPieceLanding(landed));
        });
      }
    } catch {
      setFailure("Could not pull a piece. Try again.");
    }
  }

  async function purchase() {
    if (picked.size === 0 || buy.isPending) return;
    setFailure(null);
    try {
      await buy.mutateAsync({ pieces: [...picked] });
      setPicked(new Set());
    } catch {
      // The Worker grants the whole selection or none of it, so nothing is
      // half-bought and the selection is still worth keeping.
      setFailure("Could not buy those pieces. Try again.");
    }
  }

  return (
    <>
      <AppHeader title={board.title} />

      {/*
        Full bleed, and as tall as the screen allows.
        
        The board used to be a square in the middle of a mostly-empty page: on a
        phone the picture had a third of the screen and the rest was nothing —
        which is the opposite of a thing you navigate around. `-mx-4` escapes
        the app column's padding; the flex column below gives whatever is left
        after the description to the board itself.
      */}
      {/* The height is a class, not an inline style. jsdom throws resolving
          `env()` inside a `calc()` it is asked to compute, and every role-based
          query in the subtree goes down with it — a Tailwind arbitrary value
          lives in a stylesheet the tests never parse. */}
      <div className="-mx-4 flex h-[calc(100dvh_-_var(--size-tabbar)_-_env(safe-area-inset-bottom)_-_9rem)] flex-col">
        {/* The description is NOT here any more — it is behind the `i`. It sat
            above the picture eating the height the board spent P9-04 winning
            back, and it is prose you read once against a picture you return to
            for weeks. Two copies would also be two things to keep in step. */}

        <div className="relative min-h-0 flex-1">
          <PuzzleBoard
            imageKey={board.imageKey}
            image={{ width: board.imageWidth, height: board.imageHeight }}
            grid={grid}
            owned={owned}
            hideLocked={board.hideLocked}
            selected={picked}
            onPick={open && !done ? toggle : undefined}
            resetToken={resetToken}
          />

          {/* On the board and floating, because it is about the board and
              nothing else — and a reader zoomed into a corner should not have
              to leave the picture to get back out of it. */}
          <Button
            className="absolute top-3 right-3"
            size="sm"
            variant="outline"
            tone="neutral"
            onClick={() => setResetToken((token) => token + 1)}
          >
            Fit
          </Button>
        </div>
      </div>

      {/* The word arrives with the last piece and not before: it is part of
          what finishing pays. Under the picture rather than over it, and
          padded past the fixed bar below so its last line is never covered. */}
      {done && (
        <div ref={wordRef} className="pt-4 pb-28">
          <VocabularyCard vocabulary={board.vocabulary} />
        </div>
      )}

      {/*
        Progress and the buy row are ONE bar, stacked with nothing between them.
        They were a screen apart — the bar pinned to the bottom, the progress
        left behind at the end of the scrolling column — which read as two
        unrelated things saying different numbers about the same puzzle.
      */}
      <div
        data-fab-floor
        className="app-column fixed inset-x-0 bottom-[calc(var(--size-tabbar)+env(safe-area-inset-bottom))] z-20 border-border border-t bg-void/95"
      >
        {/* The album's bar, same size and tones. The count moved *inside* it,
            where an album writes its percentage — pieces rather than percent,
            because that is the unit this screen is priced and bought in. */}
        <div className="flex items-center gap-3 px-4 pt-2">
          <ProgressBar
            className="flex-1"
            tone={done ? "lime" : "cyan"}
            value={(owned.size / total) * 100}
            label={`${owned.size}/${total}`}
            aria-label={`${board.title}: ${owned.size} of ${total} pieces`}
          />

          {/* What you have to spend, the same figure an album detail puts on
              its own buying screen. Here rather than on the row below: at 390px
              that row already carries a price and two buttons, and a 2xl number
              pushes the last of them off the edge. */}
          <span className="flex shrink-0 items-center gap-1 font-numeric text-2xl font-bold text-coin">
            <Coin size="md" />
            {balance.toLocaleString()}
          </span>
        </div>

        {failure && (
          <p role="alert" className="px-4 pt-1 font-body text-2xs text-prio-high-fg">
            {failure}
          </p>
        )}
        {full && (
          <p role="status" className="px-4 pt-1 font-body text-2xs text-ink-dim">
            {MAX_PIECES_PER_UNLOCK} at a time. Buy these and pick some more.
          </p>
        )}

        <div className="flex items-center justify-between gap-3 px-4 pt-1 pb-3">
          {/* Left of the price, and present in every state — what it has cost
              is worth asking while the puzzle is shut, and worth asking again
              once it is finished. Its own element rather than a corner of the
              price span, so the price stays a price. */}
          {/* 44px of tappable area around a 28px ring — the same trick the
              Tasks header uses for its glyph, and the same 44px rule the
              settings icon is held to. Negative margins keep the extra area
              from pushing the row taller than the buttons beside it. */}
          <button
            type="button"
            aria-label="Puzzle details"
            onClick={() => setShowing(true)}
            className="group -my-2 -ml-2 flex min-h-11 min-w-11 shrink-0 cursor-pointer items-center justify-center rounded-full focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan"
          >
            <span
              aria-hidden
              className="flex size-7 items-center justify-center rounded-full border border-border font-numeric text-sm font-bold text-ink-secondary transition-colors group-hover:border-cyan group-hover:text-cyan"
            >
              i
            </span>
          </button>

          {done ? (
            <>
              <span className="mr-auto font-body text-sm text-lime">
                Finished — the picture is whole.
              </span>
              {/* The board fills the screen, so the word below it is out of
                  sight; this is how anyone learns it is there. */}
              {board.vocabulary && !isVocabularyEmpty(board.vocabulary) && (
                <Button
                  tone="cyan"
                  size="sm"
                  variant="outline"
                  onClick={() => wordRef.current?.scrollIntoView?.({ behavior: "smooth" })}
                >
                  See the word
                </Button>
              )}
            </>
          ) : open ? (
            <>
              <span className="mr-auto flex items-center gap-1 font-body text-sm text-ink-secondary">
                {picked.size > 0 ? (
                  `${picked.size} picked`
                ) : gambling ? (
                  "A random piece"
                ) : (
                  <>
                    <Coin size="xs" />
                    <span className="font-numeric font-bold text-coin">{board.piecePrice}</span>a
                    piece
                  </>
                )}
              </span>
              {/* One button, not two. With pieces picked it buys them; with
                  none it pulls a random one, when the author priced a gamble.
                  The price on it is what this tap costs, whichever it is. */}
              <Button
                tone="lime"
                size="sm"
                disabled={!affordable || buying}
                loading={buying}
                onClick={picked.size > 0 ? purchase : gamble}
              >
                {price === null ? (
                  "Unlock"
                ) : !affordable ? (
                  "Not enough coins"
                ) : (
                  <>
                    Unlock <Coin size="xs" />
                    <span className="font-numeric">{price}</span>
                  </>
                )}
              </Button>
            </>
          ) : (
            <>
              <span className="mr-auto flex items-center gap-1 font-body text-sm text-ink-secondary">
                Opens for
                <Coin size="xs" />
                {offerPrice !== null && (
                  <s className="font-numeric text-ink-muted">{board.unlockPrice}</s>
                )}
                <span className="font-numeric font-bold text-coin">{openPrice}</span>
                {offerPrice !== null && <OfferBadge />}
              </span>
              <Button
                tone="violet"
                size="sm"
                disabled={openPrice > balance || unlock.isPending}
                loading={unlock.isPending}
                onClick={() => id && unlock.mutate({ id, price: openPrice })}
              >
                {openPrice > balance ? "Not enough coins" : "Unlock puzzle"}
              </Button>
            </>
          )}
        </div>
      </div>

      {celebrating && (
        <Celebration
          title={board.title}
          coverKey={board.imageKey}
          message={`Every piece of ${board.title} is in place.`}
          action="See the picture"
          // The puzzle's own shape: cropping the picture to a portrait card at
          // the moment it is finished would hide part of what was assembled.
          aspect={`${board.imageWidth} / ${board.imageHeight}`}
          onClose={() => setCelebrating(false)}
        />
      )}

      <PuzzleInfoDialog
        open={showing}
        title={board.title}
        description={board.description}
        spend={spend}
        onClose={() => setShowing(false)}
      />
    </>
  );
}
