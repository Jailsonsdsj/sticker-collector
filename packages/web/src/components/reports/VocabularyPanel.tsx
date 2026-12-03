import { useVocabularyStats } from "../../lib/queries";

/**
 * The word bank at a glance: how many words wait for a picture, and how many
 * are already on a puzzle.
 *
 * Fetches its own numbers rather than riding on the momentum report: the bank
 * moves when a CSV is imported or a puzzle made, not when a day closes, and
 * tying it to that report would make it stale exactly when it changed.
 *
 * A bar under the numbers shows the split, so "nearly out of words" reads
 * without arithmetic — the same reason the album shelf has an affordability cue.
 */
export function VocabularyPanel() {
  const { data } = useVocabularyStats();
  if (!data) return null;

  const { available, linked } = data;
  const total = available + linked;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex gap-6">
        <div>
          <p className="font-body text-2xs tracking-kicker text-ink-muted uppercase">Available</p>
          <p className="font-numeric text-2xl font-bold text-cyan">{available}</p>
        </div>
        <div>
          <p className="font-body text-2xs tracking-kicker text-ink-muted uppercase">On a puzzle</p>
          <p className="font-numeric text-2xl font-bold text-ink">{linked}</p>
        </div>
      </div>

      {total > 0 ? (
        <div
          role="img"
          aria-label={`${linked} of ${total} words are on a puzzle`}
          className="flex h-2 overflow-hidden rounded-full bg-surface-2"
        >
          <span className="block bg-violet" style={{ width: `${(linked / total) * 100}%` }} />
        </div>
      ) : (
        <p className="font-body text-sm text-ink-muted">
          No words yet. Import a CSV in Settings to give new puzzles their words.
        </p>
      )}

      {total > 0 && available === 0 && (
        <p className="font-body text-sm text-coin">
          The bank is empty: the next puzzle will need its word typed by hand.
        </p>
      )}
    </div>
  );
}
