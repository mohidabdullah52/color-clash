import { useEffect, useRef } from "react";
import type { CardColor } from "../../shared/engine";
import { useFocusTrap } from "../useFocusTrap";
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
  const wrapRef = useRef<HTMLDivElement | null>(null);
  useFocusTrap(wrapRef, true);

  useEffect(() => {
    if (!onCancel) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCancel();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onCancel]);

  return (
    <div
      className="modal-backdrop color-picker-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={onCancel}
    >
      <div
        ref={wrapRef}
        className="color-picker-wrap"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 className="color-picker-title">{title}</h2>
        <div className="color-grid">
          {GRID_ORDER.map(({ color, label }, idx) => (
            <button
              key={color}
              type="button"
              autoFocus={idx === 0}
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
