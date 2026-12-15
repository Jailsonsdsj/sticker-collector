import type { FillWordsResult } from "@sticker-collector/shared";
import { useState } from "react";
import { Button } from "./ui";

export interface WordFillProps {
  /** Live puzzles with no word at all. */
  wordless: number;
  /** Free words in the bank. */
  available: number;
  onFill: () => Promise<FillWordsResult>;
}

const puzzles = (n: number) => `${n} ${n === 1 ? "puzzle" : "puzzles"}`;

/**
 * Words for the puzzles made before every puzzle had to carry one.
 *
 * A new puzzle takes a bank word when it is created; one made earlier never
 * will on its own. This hands the oldest free words to the oldest wordless
 * puzzles in one go — the same order a batch of new pictures would get them.
 *
 * **Absent when nothing is wordless**, except to report what it just did: a
 * control for a problem you do not have is noise. With an empty bank it stays
 * and says why it cannot help, since the fix — importing — is right above it.
 */
export function WordFill({ wordless, available, onFill }: WordFillProps) {
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<FillWordsResult | null>(null);
  const [failed, setFailed] = useState(false);

  if (wordless === 0 && !result) return null;

  const fill = async () => {
    setPending(true);
    setFailed(false);
    try {
      setResult(await onFill());
    } catch {
      setFailed(true);
    } finally {
      setPending(false);
    }
  };

  return (
    <div className="mt-4 rounded-2xl border border-border bg-surface-1 p-3">
      {wordless > 0 && (
        <>
          <p className="font-body text-sm text-ink">
            <span className="font-numeric font-bold text-coin">{puzzles(wordless)}</span>{" "}
            {wordless === 1 ? "has" : "have"} no word.
          </p>
          <Button
            tone="cyan"
            size="sm"
            className="mt-2"
            loading={pending}
            disabled={pending || available === 0}
            onClick={() => void fill()}
          >
            Give them words
          </Button>
          {available === 0 && (
            <p className="mt-2 font-body text-xs text-ink-muted">
              Your bank has no free words. Import some first.
            </p>
          )}
        </>
      )}

      {result && (
        <p role="status" className="mt-2 font-body text-sm text-ink">
          Gave a word to <span className="font-numeric font-bold text-lime">{result.filled}</span>{" "}
          {result.filled === 1 ? "puzzle" : "puzzles"}.
          {result.remaining > 0 &&
            ` ${puzzles(result.remaining)} still need one — import more words.`}
        </p>
      )}
      {failed && (
        <p role="alert" className="mt-2 font-body text-sm text-magenta">
          Words could not be given. Try again.
        </p>
      )}
    </div>
  );
}
