import { isVocabularyEmpty, type PuzzleVocabulary } from "@sticker-collector/shared";
import { Badge } from "./ui";
import { cx } from "./ui/cx";

export interface VocabularyCardProps {
  /** Absent on a puzzle read before vocabulary existed: shows nothing. */
  vocabulary: PuzzleVocabulary | undefined;
  /**
   * Without its own frame, for a place that already has one — the viewer's
   * caption block. Framed, it stands alone under the board.
   */
  bare?: boolean;
  className?: string;
}

/**
 * The word a finished puzzle teaches.
 *
 * **Renders nothing when nothing was written.** Every puzzle made before
 * vocabulary existed has an empty entry and still belongs on the shelf and in
 * the carousel; an empty frame with five missing labels would read as a bug.
 * Only the fields that are filled appear, for the same reason.
 */
export function VocabularyCard({ vocabulary: v, bare = false, className }: VocabularyCardProps) {
  if (!v || isVocabularyEmpty(v)) return null;
  const translation = v.language === "en" ? v.translation : null;

  return (
    <section
      aria-label="Vocabulary"
      className={cx(
        bare
          ? "mt-3 border-border border-t pt-3"
          : "rounded-2xl border border-border bg-surface-1 p-4",
        className,
      )}
    >
      <div className="flex items-center gap-2">
        {v.word && (
          <h4 className="font-display text-xl tracking-display text-cyan italic">{v.word}</h4>
        )}
        <Badge size="sm" tone="cyan">
          {v.language === "en" ? "EN" : "PT"}
        </Badge>
      </div>

      <dl className="mt-2 flex flex-col gap-2 font-body text-md text-ink-secondary">
        {v.meaning && <Entry term="Meaning">{v.meaning}</Entry>}
        {v.example && (
          <Entry term="Example">
            <q className="italic">{v.example}</q>
          </Entry>
        )}
        {v.synonym && <Entry term="Synonym">{v.synonym}</Entry>}
        {translation && <Entry term="Português">{translation}</Entry>}
      </dl>
    </section>
  );
}

function Entry({ term, children }: { term: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="font-body text-2xs text-ink-dim uppercase">{term}</dt>
      <dd className="whitespace-pre-line leading-relaxed">{children}</dd>
    </div>
  );
}
