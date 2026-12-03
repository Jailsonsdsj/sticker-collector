-- Custom migration (data, not schema — drizzle-kit cannot generate this).
--
-- Every existing puzzle that already carries a word gets a LINKED row in the
-- new word bank, so the Stats tab's "linked" count includes the words written
-- before the bank existed rather than starting from zero.
--
-- Deleted puzzles are skipped: their words are not in use. Puzzles without a
-- word are skipped: there is nothing to record.
INSERT INTO vocabulary_word (id, user_id, language, word, meaning, example, synonym, translation, puzzle_id, created_at)
SELECT
  lower(hex(randomblob(16))),
  p.user_id,
  CASE WHEN p.vocab_language = 'pt' THEN 'pt' ELSE 'en' END,
  trim(p.vocab_word),
  p.vocab_meaning,
  p.vocab_example,
  p.vocab_synonym,
  CASE WHEN p.vocab_language = 'pt' THEN NULL ELSE p.vocab_translation END,
  p.id,
  p.created_at
FROM puzzle p
WHERE p.deleted_at IS NULL
  AND p.vocab_word IS NOT NULL
  AND trim(p.vocab_word) <> '';
