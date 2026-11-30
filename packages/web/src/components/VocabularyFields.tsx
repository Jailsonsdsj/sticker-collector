import { VOCAB_LANGUAGES, type VocabLanguage } from "@sticker-collector/shared";
import type { DraftVocabulary } from "../lib/vocabularyDraft";
import { Chip, Field, Input, Textarea } from "./ui";

export interface VocabularyFieldsProps {
  /** Prefixes every input id, so several of these can share a screen. */
  idPrefix: string;
  value: DraftVocabulary;
  onChange: (next: DraftVocabulary) => void;
  disabled?: boolean;
  size?: "sm" | "md";
}

const LANGUAGE_LABEL: Record<VocabLanguage, string> = { en: "English", pt: "Português" };

/**
 * The word a puzzle teaches: its language, the word, what it means, a phrase
 * using it, one synonym and — for an English word only — its Portuguese.
 *
 * Controlled and stateless, because it appears in three places: the new-puzzle
 * form, each row of a batch, and the edit sheet. Every field is optional; a
 * puzzle with none of them is still a puzzle.
 *
 * The translation box **disappears** for Portuguese rather than going disabled:
 * a greyed field still reads as something the form wants. What was typed in it
 * is kept in the draft, so a mis-tap on the toggle costs nothing.
 */
export function VocabularyFields({
  idPrefix,
  value,
  onChange,
  disabled,
  size = "md",
}: VocabularyFieldsProps) {
  const set = (field: keyof DraftVocabulary) => (next: string) =>
    onChange({ ...value, [field]: next });

  return (
    <div className="flex flex-col gap-3">
      <Field label="Language">
        <div className="flex gap-2">
          {VOCAB_LANGUAGES.map((language) => (
            <Chip
              key={language}
              tone="cyan"
              shape="rounded"
              size="sm"
              font="body"
              selected={value.language === language}
              disabled={disabled}
              onClick={() => onChange({ ...value, language })}
            >
              {LANGUAGE_LABEL[language]}
            </Chip>
          ))}
        </div>
      </Field>

      <Input
        id={`${idPrefix}-word`}
        label="Word"
        size={size}
        value={value.word}
        disabled={disabled}
        onChange={(e) => set("word")(e.target.value)}
      />
      <Textarea
        id={`${idPrefix}-meaning`}
        label="Meaning"
        rows={2}
        size={size}
        value={value.meaning}
        disabled={disabled}
        onChange={(e) => set("meaning")(e.target.value)}
      />
      <Textarea
        id={`${idPrefix}-example`}
        label="Example"
        hint="the word in a phrase"
        rows={2}
        size={size}
        value={value.example}
        disabled={disabled}
        onChange={(e) => set("example")(e.target.value)}
      />
      <Input
        id={`${idPrefix}-synonym`}
        label="Synonym"
        size={size}
        value={value.synonym}
        disabled={disabled}
        onChange={(e) => set("synonym")(e.target.value)}
      />
      {value.language === "en" && (
        <Input
          id={`${idPrefix}-translation`}
          label="Translation"
          hint="in Portuguese"
          size={size}
          value={value.translation}
          disabled={disabled}
          onChange={(e) => set("translation")(e.target.value)}
        />
      )}
    </div>
  );
}
