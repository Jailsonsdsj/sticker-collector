import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import { type DraftVocabulary, EMPTY_DRAFT_VOCABULARY } from "../lib/vocabularyDraft";
import { VocabularyFields } from "./VocabularyFields";

function Harness({ start = EMPTY_DRAFT_VOCABULARY }: { start?: DraftVocabulary }) {
  const [value, setValue] = useState(start);
  return (
    <>
      <VocabularyFields idPrefix="v" value={value} onChange={setValue} />
      <output data-testid="value">{JSON.stringify(value)}</output>
    </>
  );
}

const value = () => JSON.parse(screen.getByTestId("value").textContent ?? "{}") as DraftVocabulary;

describe("the vocabulary fields", () => {
  it("offers all five boxes for an English word", () => {
    render(<Harness />);
    for (const label of [/^word/i, /meaning/i, /example/i, /synonym/i, /translation/i]) {
      expect(screen.getByLabelText(label)).toBeInTheDocument();
    }
    expect(screen.getByRole("button", { name: "English" })).toHaveAttribute("aria-pressed", "true");
  });

  it("takes the translation away for a Portuguese word — it is a translation INTO Portuguese", async () => {
    const user = userEvent.setup();
    render(<Harness />);

    await user.click(screen.getByRole("button", { name: "Português" }));

    expect(screen.queryByLabelText(/translation/i)).not.toBeInTheDocument();
    expect(screen.getByLabelText(/^word/i)).toBeInTheDocument();
    expect(value().language).toBe("pt");
  });

  it("keeps a typed translation across a mis-tap on the language", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.type(screen.getByLabelText(/translation/i), "porto");

    await user.click(screen.getByRole("button", { name: "Português" }));
    await user.click(screen.getByRole("button", { name: "English" }));

    expect(screen.getByLabelText(/translation/i)).toHaveValue("porto");
  });

  it("reports each field as it is typed", async () => {
    const user = userEvent.setup();
    render(<Harness />);

    await user.type(screen.getByLabelText(/^word/i), "harbour");
    await user.type(screen.getByLabelText(/synonym/i), "port");

    expect(value()).toMatchObject({ word: "harbour", synonym: "port" });
  });
});
