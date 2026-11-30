import { IMAGE_SIZES } from "@sticker-collector/shared";
import { type Dispatch, useState } from "react";
import { imageSrc } from "../lib/imageUpload";
import {
  type DraftAction,
  type DraftPicture,
  draftGrid,
  type PuzzleDraft,
} from "../lib/puzzleDraft";
import { isDraftVocabularyEmpty } from "../lib/vocabularyDraft";
import { Button, Input } from "./ui";
import { VocabularyFields } from "./VocabularyFields";

export interface PictureListProps {
  draft: PuzzleDraft;
  dispatch: Dispatch<DraftAction>;
  disabled?: boolean;
}

/**
 * A batch, one row per picture: its own title, its own word, and Remove.
 *
 * The cut and the prices are the form's and shared; the title and the
 * vocabulary are the picture's, the way an album's stickers each carry their
 * own title and description while the album prices them all.
 */
export function PictureList({ draft, dispatch, disabled }: PictureListProps) {
  return (
    <ul className="flex flex-col gap-4">
      {draft.pictures.map((picture, index) => (
        <Row
          key={picture.imageKey}
          draft={draft}
          picture={picture}
          index={index}
          dispatch={dispatch}
          disabled={disabled}
        />
      ))}
    </ul>
  );
}

function Row({
  draft,
  picture,
  index,
  dispatch,
  disabled,
}: PictureListProps & { picture: DraftPicture; index: number }) {
  // Folded by default: five boxes under every row of a twelve-picture batch is
  // a form nobody can see the end of. Open from the start when it has a word,
  // so a filled-in entry is never hidden behind a toggle.
  const [open, setOpen] = useState(() => !isDraftVocabularyEmpty(picture.vocabulary));
  const grid = draftGrid(draft, picture);
  const name = picture.title || `picture ${index + 1}`;

  return (
    <li className="flex flex-col gap-2">
      <div className="flex items-center gap-3">
        <Thumb imageKey={picture.imageKey} alt="" small />
        <Input
          id={`puzzle-title-${index}`}
          label={`Title ${index + 1}`}
          hint={`cut ${grid.rows} × ${grid.cols}`}
          required
          size="sm"
          className="flex-1"
          value={picture.title}
          disabled={disabled}
          onChange={(e) =>
            dispatch({ kind: "pictureTitle", imageKey: picture.imageKey, value: e.target.value })
          }
        />
        <Button
          variant="ghost"
          tone="magenta"
          size="sm"
          disabled={disabled}
          aria-label={`Remove ${name}`}
          onClick={() => dispatch({ kind: "removeImage", imageKey: picture.imageKey })}
        >
          Remove
        </Button>
      </div>

      <Button
        variant="ghost"
        tone="cyan"
        size="sm"
        className="self-start"
        aria-expanded={open}
        aria-label={`Vocabulary for ${name}`}
        onClick={() => setOpen((was) => !was)}
      >
        {open ? "Hide vocabulary" : "Vocabulary"}
      </Button>
      {open && (
        <VocabularyFields
          idPrefix={`puzzle-${index}-vocab`}
          size="sm"
          value={picture.vocabulary}
          disabled={disabled}
          onChange={(value) =>
            dispatch({ kind: "pictureVocabulary", imageKey: picture.imageKey, value })
          }
        />
      )}
    </li>
  );
}

export function Thumb({
  imageKey,
  alt,
  small,
}: {
  imageKey: string;
  alt: string;
  small?: boolean;
}) {
  return (
    <img
      src={imageSrc(imageKey)}
      alt={alt}
      width={IMAGE_SIZES.puzzle.width}
      height={IMAGE_SIZES.puzzle.height}
      className={`${small ? "size-16" : "size-24"} shrink-0 rounded-xl object-cover`}
    />
  );
}
