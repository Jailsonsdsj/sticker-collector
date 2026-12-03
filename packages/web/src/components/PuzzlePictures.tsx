import type { AvailableWord, Size } from "@sticker-collector/shared";
import type { Dispatch } from "react";
import { type DraftAction, isBatch, type PuzzleDraft } from "../lib/puzzleDraft";
import { PictureList, Thumb } from "./PuzzlePictureList";
import { Field } from "./ui";
import { ImagePicker } from "./wizard/ImagePicker";

export interface PuzzlePicturesProps {
  draft: PuzzleDraft;
  dispatch: Dispatch<DraftAction>;
  disabled?: boolean;
  /** The bank's next words, one per picture in order. */
  words?: readonly AvailableWord[];
  wordsLoading?: boolean;
}

/**
 * The picture field of the puzzle form: one picture, or a batch of them.
 *
 * Picking several files at once makes one puzzle per picture, each named after
 * its file — the same rule a single picture follows — and sharing the cut and
 * the prices the rest of the form sets. A batch lists every picture with its
 * own title, since the form's single Title field cannot name five puzzles.
 */
export function PuzzlePictures({
  draft,
  dispatch,
  disabled,
  words = [],
  wordsLoading = false,
}: PuzzlePicturesProps) {
  const add = (imageKey: string, size: Size, fileName: string) =>
    dispatch({ kind: "addImage", value: imageKey, ...size, fileName });
  const replace = (imageKey: string, size: Size, fileName: string) =>
    dispatch({ kind: "image", value: imageKey, ...size, fileName });

  const [only] = draft.pictures;
  const batch = isBatch(draft);

  // ONE return, with the batch picker always at the same place in the tree.
  // Its queue of selected files lives in its own state, and the first image it
  // hands over changes this field's shape — a picker rendered per branch is
  // unmounted at that moment and the rest of the selection is lost with it.
  return (
    <Field
      label={batch ? `Pictures · ${draft.pictures.length} puzzles` : "Picture"}
      hint={
        batch
          ? "one puzzle each, with the same pieces and prices"
          : only
            ? "any shape — it is cut into a grid"
            : "any shape — pick several to make one puzzle each"
      }
    >
      <div className="flex flex-col gap-3">
        {batch ? (
          <PictureList
            draft={draft}
            dispatch={dispatch}
            disabled={disabled}
            words={words}
            wordsLoading={wordsLoading}
          />
        ) : only ? (
          // Full colour here. The grey cover is what the LIST shows for an
          // unfinished puzzle; this is the author looking at their own picture
          // before they seal it.
          <Thumb imageKey={only.imageKey} alt="The picture, uncut" />
        ) : null}

        <div className="flex flex-wrap items-center gap-3">
          {only && !batch ? (
            <ImagePicker kind="puzzle" label="Replace" disabled={disabled} onPicked={replace} />
          ) : null}
          <ImagePicker
            kind="puzzle"
            label={only ? "Add more" : "Choose pictures"}
            multiple
            disabled={disabled}
            onPicked={add}
          />
        </div>
      </div>
    </Field>
  );
}
