import type { CardColor } from "../../shared/engine";
import { ColorShape } from "./Card";

interface ColorPickerProps {
  title?: string;
  onPick: (color: CardColor) => void;
  onCancel?: () => void;
}

const GRID_ORDER: { color: CardColor; label: string }[] = [
  { color: "red", label: "RED" },
  { color: "blue", label: "BLUE" },
  { color: "yellow", label: "YELLOW" },
  { color: "green", label: "GREEN" },
];

export function ColorPicker({
  title = "PICK A COLOR",
  onPick,
  onCancel,
}: ColorPickerProps) {
  return (
    <div
      className="modal-backdrop color-picker-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={onCancel}
    >
      <div className="color-picker-wrap" onClick={(e) => e.stopPropagation()}>
        <h2 className="color-picker-title">{title}</h2>
        <div className="color-grid">
          {GRID_ORDER.map(({ color, label }) => (
            <button
              key={color}
              type="button"
              className={`color-choice-btn ${color}`}
              onClick={() => onPick(color)}
            >
              <ColorShape color={color} size="44px" className="picker-shape" />
              <span>{label}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
