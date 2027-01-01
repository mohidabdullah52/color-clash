import { useId, type CSSProperties } from "react";
import type { Card as CardModel, CardColor } from "../../shared/engine";

export const COLOR_HEX: Record<CardColor, string> = {
  red: "#ef2e41",
  yellow: "#f7b713",
  green: "#11a849",
  blue: "#1677e8",
};

export const COLOR_NAME: Record<CardColor, string> = {
  red: "Red",
  yellow: "Yellow",
  green: "Green",
  blue: "Blue",
};

export function ColorShape({
  color,
  size = "1em",
  className = "",
}: {
  color: CardColor;
  size?: string | number;
  className?: string;
}) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      className={className}
      aria-hidden="true"
      style={{ display: "inline-block", flexShrink: 0 }}
    >
      {color === "red" && <circle cx="12" cy="12" r="8.5" fill="currentColor" />}
      {color === "yellow" && (
        <path
          fill="currentColor"
          d="M12 2.4l2.9 6.1 6.7.9-4.9 4.7 1.2 6.6-5.9-3.2-5.9 3.2 1.2-6.6-4.9-4.7 6.7-.9z"
        />
      )}
      {color === "green" && (
        <path fill="currentColor" d="M12 2.5l9.5 9.5L12 21.5 2.5 12z" />
      )}
      {color === "blue" && (
        <path fill="currentColor" d="M12 3.2l9.6 16.8H2.4z" />
      )}
    </svg>
  );
}

/** Inline SVG icon for the center diamond matching refs/08-cards.png. */
function renderCenterArt(card: CardModel, clipId: string) {
  if (card.kind === "number") {
    const needsBar = card.number === 6 || card.number === 9;
    return (
      <span className={`cc-card-num ${needsBar ? "cc-num-bar" : ""}`}>
        {card.number}
      </span>
    );
  }

  if (card.kind === "skip") {
    return (
      <svg viewBox="0 0 64 64" className="cc-center-svg" aria-hidden="true">
        <circle cx="32" cy="32" r="22" fill="none" stroke="currentColor" strokeWidth="9" />
        <line
          x1="16.5"
          y1="47.5"
          x2="47.5"
          y2="16.5"
          stroke="currentColor"
          strokeWidth="9"
          strokeLinecap="round"
        />
      </svg>
    );
  }

  if (card.kind === "reverse") {
    return (
      <svg viewBox="0 0 64 64" className="cc-center-svg" aria-hidden="true">
        <path
          d="M13 22 H46"
          fill="none"
          stroke="currentColor"
          strokeWidth="8"
          strokeLinecap="round"
        />
        <path
          d="M36 12 L49 22 L36 32"
          fill="none"
          stroke="currentColor"
          strokeWidth="8"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M51 42 H18"
          fill="none"
          stroke="currentColor"
          strokeWidth="8"
          strokeLinecap="round"
        />
        <path
          d="M28 32 L15 42 L28 52"
          fill="none"
          stroke="currentColor"
          strokeWidth="8"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }

  if (card.kind === "draw2") {
    return <span className="cc-card-plus2">+2</span>;
  }

  if (card.kind === "wild") {
    return (
      <svg viewBox="0 0 64 64" className="cc-wild-svg" aria-hidden="true">
        <clipPath id={clipId}>
          <rect x="4" y="4" width="56" height="56" rx="13" />
        </clipPath>
        <g clipPath={`url(#${clipId})`}>
          <rect x="4" y="4" width="28" height="28" fill="#f7b713" />
          <rect x="32" y="4" width="28" height="28" fill="#ef2e41" />
          <rect x="4" y="32" width="28" height="28" fill="#11a849" />
          <rect x="32" y="32" width="28" height="28" fill="#1677e8" />
        </g>
      </svg>
    );
  }

  // wild4 — matches refs/08-cards.png: rounded 4-quadrant square + bold white +4
  return (
    <div className="cc-wild4-wrap">
      <svg viewBox="0 0 64 64" className="cc-wild-svg" aria-hidden="true">
        <clipPath id={clipId}>
          <rect x="3" y="3" width="58" height="58" rx="13" />
        </clipPath>
        <g clipPath={`url(#${clipId})`}>
          <rect x="3" y="3" width="29" height="29" fill="#f7b713" />
          <rect x="32" y="3" width="29" height="29" fill="#ef2e41" />
          <rect x="3" y="32" width="29" height="29" fill="#11a849" />
          <rect x="32" y="32" width="29" height="29" fill="#1677e8" />
        </g>
      </svg>
      <span className="cc-wild4-text">+4</span>
    </div>
  );
}

/** Inline corner value SVG/text matching refs/08-cards.png */
function renderCornerValue(card: CardModel) {
  if (card.kind === "number") return <span>{card.number}</span>;
  if (card.kind === "draw2") return <span>+2</span>;
  if (card.kind === "wild4") return <span>+4</span>;
  if (card.kind === "wild") {
    return (
      <svg viewBox="0 0 24 24" width="1em" height="1em" aria-hidden="true">
        <path
          fill="currentColor"
          d="M12 2.2l2.9 6.2 6.8.9-4.9 4.7 1.2 6.7-6-3.2-6 3.2 1.2-6.7-4.9-4.7 6.8-.9z"
        />
      </svg>
    );
  }
  if (card.kind === "skip") {
    return (
      <svg viewBox="0 0 24 24" width="0.95em" height="0.95em" aria-hidden="true">
        <circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" strokeWidth="3.2" />
        <line x1="6" y1="18" x2="18" y2="6" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" />
      </svg>
    );
  }
  // reverse
  return (
    <svg viewBox="0 0 24 24" width="1em" height="1em" aria-hidden="true">
      <path d="M4 8.5h13M13.5 4.5L18 8.5l-4.5 4" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M20 15.5H7M10.5 11.5L6 15.5l4.5 4" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function cardAriaLabel(card: CardModel): string {
  const colorLabel =
    card.color === "wild"
      ? card.chosenColor
        ? `Wild (${COLOR_NAME[card.chosenColor]})`
        : "Wild"
      : COLOR_NAME[card.color];
  switch (card.kind) {
    case "number":
      return `${colorLabel} ${card.number}`;
    case "skip":
      return `${colorLabel} Skip`;
    case "reverse":
      return `${colorLabel} Reverse`;
    case "draw2":
      return `${colorLabel} Draw Two`;
    case "wild":
      return card.chosenColor ? `Wild, ${COLOR_NAME[card.chosenColor]}` : "Wild";
    case "wild4":
      return card.chosenColor
        ? `Wild Draw Four, ${COLOR_NAME[card.chosenColor]}`
        : "Wild Draw Four";
  }
}

interface CardProps {
  card: CardModel;
  width?: number;
  className?: string;
}

export function Card({ card, width = 82, className = "" }: CardProps) {
  const clipId = useId();
  const height = Math.round(width * 1.44);
  const isWild = card.color === "wild";
  const style: CSSProperties = {
    ["--card-w" as string]: `${width}px`,
    ["--card-h" as string]: `${height}px`,
    ...(card.chosenColor
      ? { ["--chosen-color-hex" as string]: COLOR_HEX[card.chosenColor] }
      : {}),
  };

  return (
    <div
      className={`cc-card ${card.chosenColor ? "chosen-ring" : ""} ${className}`}
      data-color={card.color}
      style={style}
      aria-label={cardAriaLabel(card)}
    >
      <div className="cc-card-inner">
        {!isWild && <div className="cc-card-diamond" />}

        <div className="cc-card-corner tl">
          {renderCornerValue(card)}
          {!isWild && (
            <ColorShape color={card.color as CardColor} size="0.62em" className="cc-corner-shape" />
          )}
        </div>

        <div className={`cc-card-center ${isWild ? "wild-center" : ""}`}>
          {renderCenterArt(card, clipId)}
        </div>

        {!isWild && (
          <div className="cc-card-corner br">
            {renderCornerValue(card)}
            <ColorShape color={card.color as CardColor} size="0.62em" className="cc-corner-shape" />
          </div>
        )}
      </div>
    </div>
  );
}

export function CardBack({ width = 82, className = "" }: { width?: number; className?: string }) {
  const height = Math.round(width * 1.44);
  const style: CSSProperties = {
    ["--card-w" as string]: `${width}px`,
    ["--card-h" as string]: `${height}px`,
  };
  return (
    <div className={`card-back ${className}`} style={style} aria-hidden="true">
      <div className="card-back-inner">
        <div className="card-back-diamond">
          <span>CC</span>
        </div>
      </div>
    </div>
  );
}
