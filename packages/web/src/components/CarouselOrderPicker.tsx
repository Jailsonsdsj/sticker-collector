import { useState } from "react";
import {
  CAROUSEL_ORDER_LABEL,
  CAROUSEL_ORDERS,
  type CarouselOrder,
  loadCarouselOrder,
  saveCarouselOrder,
} from "../lib/carouselOrder";
import { SettingsPanel } from "./SettingsPanel";
import { Chip } from "./ui";

/**
 * The order the floating button's carousel shows finished puzzles in.
 *
 * Chips, like the piece presets: three short options, one of them chosen.
 * Takes effect the next time the carousel opens, and `Random` reshuffles on
 * every opening rather than once here — a shuffle fixed in Settings would be
 * just another fixed order.
 */
export function CarouselOrderPicker() {
  const [chosen, setChosen] = useState<CarouselOrder>(loadCarouselOrder);

  const choose = (order: CarouselOrder) => {
    setChosen(order);
    saveCarouselOrder(order);
  };

  return (
    <SettingsPanel
      label="Vocabulary carousel"
      title="Vocabulary"
      description="The order the floating book button shows your finished puzzles in. Random shuffles them each time it opens."
    >
      <div className="flex flex-wrap gap-2">
        {CAROUSEL_ORDERS.map((order) => (
          <Chip
            key={order}
            tone="cyan"
            shape="rounded"
            font="body"
            selected={chosen === order}
            onClick={() => choose(order)}
          >
            {CAROUSEL_ORDER_LABEL[order]}
          </Chip>
        ))}
      </div>
    </SettingsPanel>
  );
}
