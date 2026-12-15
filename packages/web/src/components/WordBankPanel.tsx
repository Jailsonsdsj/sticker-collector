import {
  type CsvProblem,
  type ImportVocabularyResult,
  readVocabularyCsv,
  VOCABULARY_CSV_TEMPLATE,
} from "@sticker-collector/shared";
import { useRef, useState } from "react";
import { useFillWordless, useImportVocabulary } from "../lib/mutations";
import { useVocabularyStats } from "../lib/queries";
import { SettingsPanel } from "./SettingsPanel";
import { Button } from "./ui";
import { WordFill } from "./WordFill";

/** Problems listed under the result. A file with 300 bad rows needs the first few, not all. */
const SHOWN_PROBLEMS = 5;

const TEMPLATE_HREF = `data:text/csv;charset=utf-8,${encodeURIComponent(VOCABULARY_CSV_TEMPLATE)}`;

/**
 * The word bank: import a CSV of words for puzzles that do not exist yet.
 *
 * The file is read and checked **in the browser** — the Worker has 10 ms and
 * a CSV is the client's to parse — then sent 200 rows at a time. Rows that
 * cannot be used are reported by line and skipped; the rest still import.
 * Words already in the bank are skipped too, so importing the same file twice
 * is harmless.
 *
 * The template link is the format's documentation: a header and three rows
 * covering an English word, every optional field, and a Portuguese word.
 */
export function WordBankPanel() {
  const input = useRef<HTMLInputElement>(null);
  const importWords = useImportVocabulary();
  // `?? 0` below: a stats payload from a Worker older than this field has no
  // `wordless`, and the fill must stay hidden rather than read `undefined > 0`.
  const fillWords = useFillWordless();
  const stats = useVocabularyStats();
  const [result, setResult] = useState<ImportVocabularyResult | null>(null);
  const [problems, setProblems] = useState<CsvProblem[]>([]);
  const [failed, setFailed] = useState<string | null>(null);

  const onFile = async (file: File) => {
    setResult(null);
    setFailed(null);
    const { words, problems: found } = readVocabularyCsv(await file.text());
    setProblems(found);
    if (words.length === 0) return;
    try {
      setResult(await importWords.mutateAsync(words));
    } catch {
      setFailed(
        "The import stopped part-way. Import the same file again — words already in your bank are skipped.",
      );
    }
  };

  return (
    <SettingsPanel
      label="Word bank"
      title="Word bank"
      description="Words waiting for new puzzles. Each new puzzle takes the oldest free word; import them from a CSV file."
    >
      {stats.data && (
        <p className="mb-3 font-numeric text-sm text-ink-secondary">
          <span className="font-bold text-cyan">{stats.data.available}</span> free ·{" "}
          <span className="font-bold text-ink">{stats.data.linked}</span> in puzzles
        </p>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <input
          ref={input}
          type="file"
          accept=".csv,text/csv"
          aria-label="Vocabulary CSV file"
          className="sr-only"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) void onFile(file);
          }}
        />
        <Button
          tone="cyan"
          size="sm"
          loading={importWords.isPending}
          disabled={importWords.isPending}
          onClick={() => input.current?.click()}
        >
          Import CSV
        </Button>
        <a
          href={TEMPLATE_HREF}
          download="vocabulary-template.csv"
          className="font-body text-sm font-bold text-cyan underline"
        >
          Download template
        </a>
      </div>

      <p className="mt-3 font-body text-xs text-ink-muted">
        Columns: <code>language</code> (en or pt, empty means en), <code>word</code> (required),{" "}
        <code>meaning</code>, <code>example</code>, <code>synonym</code>, <code>translation</code>{" "}
        (Portuguese, English words only). The first line must name the columns.
      </p>

      {result && (
        <p role="status" className="mt-3 font-body text-sm text-ink">
          Imported <span className="font-numeric font-bold text-lime">{result.imported}</span>{" "}
          {result.imported === 1 ? "word" : "words"}.
          {result.duplicates > 0 && ` ${result.duplicates} already in your bank were skipped.`}
        </p>
      )}
      {failed && (
        <p role="alert" className="mt-3 font-body text-sm text-magenta">
          {failed}
        </p>
      )}
      {stats.data && (
        <WordFill
          wordless={stats.data.wordless ?? 0}
          available={stats.data.available}
          onFill={() => fillWords.mutateAsync()}
        />
      )}

      {problems.length > 0 && (
        <div role="alert" className="mt-3 font-body text-sm text-coin">
          <p>
            {problems.length} {problems.length === 1 ? "row was" : "rows were"} skipped:
          </p>
          <ul className="mt-1 list-disc pl-5 text-ink-secondary">
            {problems.slice(0, SHOWN_PROBLEMS).map((problem) => (
              <li key={problem.line}>
                Line {problem.line}: {problem.message}
              </li>
            ))}
          </ul>
        </div>
      )}
    </SettingsPanel>
  );
}
