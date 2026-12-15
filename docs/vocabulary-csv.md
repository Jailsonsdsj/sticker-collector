# Importing words: the vocabulary CSV

The word bank holds words before any picture exists. Every new puzzle takes the
**oldest free word**, so words are used in the order they appear in the file.
When the bank is empty, the puzzle form asks you to type a word by hand.

Import from **Settings → Word bank → Import CSV**. The same panel has a
**Download template** link; the file below is that template.

## Format

The first line must name the columns. Columns are matched by name (any order,
any capitalisation), and columns not listed here are ignored.

| Column        | Required | What it holds |
|---------------|----------|---------------|
| `language`    | no       | `en` or `pt`. Empty means `en`. |
| `word`        | **yes**  | The word itself. Up to 100 characters. |
| `meaning`     | no       | What it means. Up to 500 characters. |
| `example`     | no       | A sentence using it. Up to 500 characters. |
| `synonym`     | no       | Up to 100 characters. |
| `translation` | no       | The Portuguese translation. **English words only.** It is ignored on a `pt` row. |

Standard CSV rules apply: a field containing a comma, a quote or a line break is
wrapped in double quotes, and a quote inside one is written twice (`""`).
Spreadsheet exports ("CSV UTF-8" in Excel, "Comma-separated values" in Google
Sheets and Numbers) already do this.

## Example

[`examples/vocabulary-template.csv`](examples/vocabulary-template.csv):

```csv
language,word,meaning,example,synonym,translation
en,harbour,"A sheltered place on the coast where boats are kept.","The boats rocked gently in the harbour.",port,porto
en,lighthouse,A tower with a bright light that guides ships.,The lighthouse flashed every ten seconds.,beacon,farol
pt,saudade,Sentimento de falta de algo ou alguém.,Sinto saudade da praia.,nostalgia,
```

The smallest valid file is a header and one word per line:

```csv
word
harbour
lighthouse
```

## What happens on import

- **Duplicates are skipped.** The same word in the same language (ignoring case
  and surrounding spaces) is imported once, whether it is already in the bank,
  already on a puzzle, or repeated in the file. Importing the same file twice
  adds nothing the second time, so a failed import can be retried safely.
- **Bad rows are skipped, not fatal.** A row with no word, an unknown language,
  or a field that is too long is reported by line number; the rest import.
- **Large files are fine.** The file is sent 200 rows at a time.

## Where words go after that

- Creating a puzzle **claims** the next free word and copies it onto the puzzle.
  Editing the puzzle's word later changes the puzzle only.
- **Deleting a puzzle returns its word** to the bank as free.
- **Puzzles made before the bank** have no word and never claim one on their
  own. Settings › Word bank shows how many there are; **Give them words** hands
  the oldest free words to the oldest of them, one each, until the bank runs
  out. A puzzle with anything written in its entry — even only a meaning — is
  left alone.
- The **Stats** tab shows how many words are available and how many are on a
  puzzle.
- The word bank is included in **backups**.
