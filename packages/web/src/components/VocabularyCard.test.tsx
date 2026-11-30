import { EMPTY_VOCABULARY } from "@sticker-collector/shared";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { VocabularyCard } from "./VocabularyCard";

const harbour = {
  language: "en" as const,
  word: "harbour",
  meaning: "A sheltered place for ships.",
  example: "The boats rocked in the harbour.",
  synonym: "port",
  translation: "porto",
};

describe("the vocabulary card", () => {
  it("shows every field that was written", () => {
    render(<VocabularyCard vocabulary={harbour} />);

    expect(screen.getByRole("heading", { name: "harbour" })).toBeInTheDocument();
    expect(screen.getByText("EN")).toBeInTheDocument();
    expect(screen.getByText(harbour.meaning)).toBeInTheDocument();
    expect(screen.getByText(harbour.example)).toBeInTheDocument();
    expect(screen.getByText("port")).toBeInTheDocument();
    expect(screen.getByText("porto")).toBeInTheDocument();
  });

  it("renders nothing at all for a puzzle with no word", () => {
    // Every puzzle made before vocabulary existed is one of these, and an empty
    // frame under the board would read as something that failed to load.
    const { container } = render(<VocabularyCard vocabulary={EMPTY_VOCABULARY} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("leaves out the fields that are empty instead of labelling nothing", () => {
    render(<VocabularyCard vocabulary={{ ...EMPTY_VOCABULARY, word: "dusk" }} />);

    expect(screen.getByRole("heading", { name: "dusk" })).toBeInTheDocument();
    expect(screen.queryByText("Meaning")).not.toBeInTheDocument();
    expect(screen.queryByText("Synonym")).not.toBeInTheDocument();
  });

  it("shows no translation for a Portuguese word, even one left in the data", () => {
    render(<VocabularyCard vocabulary={{ ...harbour, language: "pt", word: "saudade" }} />);

    expect(screen.getByText("PT")).toBeInTheDocument();
    expect(screen.queryByText("porto")).not.toBeInTheDocument();
  });
});
