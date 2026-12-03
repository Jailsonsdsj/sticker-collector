import type { AvailableWord } from "@sticker-collector/shared";
import { Link } from "react-router";
import type { DraftVocabulary } from "../lib/vocabularyDraft";
import { VocabularyCard } from "./VocabularyCard";
import { VocabularyFields } from "./VocabularyFields";

export interface WordAssignmentProps {
  /** The bank's word for this picture, or null when the bank has run out. */
  word: AvailableWord | null;
  /** The bank has not answered yet — say nothing rather than warn wrongly. */
  loading: boolean;
  /** The word typed by hand, used only when `word` is null. */
  manual: DraftVocabulary;
  onManual: (next: DraftVocabulary) => void;
  idPrefix: string;
  size?: "sm" | "md";
  disabled?: boolean;
}

/**
 * The word a new puzzle will carry.
 *
 * **From the bank** when it has one free: shown, not editable here — it is
 * the oldest imported word, and the puzzle's copy can be edited after it is
 * made. **Typed by hand** when the bank is empty, with a warning that says
 * why and where more words come from: every new puzzle needs a word.
 */
export function WordAssignment({
  word,
  loading,
  manual,
  onManual,
  idPrefix,
  size = "md",
  disabled,
}: WordAssignmentProps) {
  if (loading) {
    return <p className="font-body text-sm text-ink-muted">Finding a word in your bank…</p>;
  }

  if (word) {
    return (
      <div className="rounded-2xl border border-cyan/40 bg-surface-1 p-3">
        <p className="font-body text-2xs tracking-kicker text-cyan uppercase">
          From your word bank
        </p>
        <VocabularyCard vocabulary={word} bare className="mt-1 border-t-0 pt-0" />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <p
        role="alert"
        className="rounded-xl border border-coin/40 bg-coin/10 px-3 py-2 font-body text-sm text-ink"
      >
        No free words in your bank. Type one for this puzzle, or{" "}
        <Link to="/settings" className="font-bold text-coin underline">
          import more in Settings
        </Link>
        .
      </p>
      <VocabularyFields
        idPrefix={idPrefix}
        size={size}
        value={manual}
        disabled={disabled}
        onChange={onManual}
      />
    </div>
  );
}
