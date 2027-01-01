import { useEffect, useMemo, useRef, useState } from "react";
import type { Card as CardModel, CardColor } from "../../shared/engine";
import {
  ALLOWED_EMOJIS,
  type ClientMessage,
  type ReactionMessage,
  type RoomSeatView,
  type RoomStateView,
} from "../../shared/protocol";
import { isMuted, setMuted, sfx } from "../audio";
import { Card, CardBack, COLOR_NAME, ColorShape } from "./Card";
import { ColorPicker } from "./ColorPicker";
import { ResultsModal } from "./ResultsModal";

interface GameViewProps {
  room: RoomStateView;
  connected: boolean;
  reactions: ReactionMessage[];
  serverOffset: number;
  send: (msg: ClientMessage) => void;
  onLeave: () => void;
}

function formatSeatName(seat: { name: string; isBot: boolean }): string {
  return seat.isBot && !seat.name.toLowerCase().includes("bot")
    ? `${seat.name} bot`
    : seat.name;
}

function useViewport() {
  const [vp, setVp] = useState(() => ({
    w: typeof window !== "undefined" ? window.innerWidth : 390,
    h: typeof window !== "undefined" ? window.innerHeight : 844,
  }));
  useEffect(() => {
    const onResize = () => setVp({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  return vp;
}

function SoundIcon({ muted }: { muted: boolean }) {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M11 5L6 9H3v6h3l5 4V5z" fill="currentColor" stroke="none" />
      {muted ? (
        <path d="M16 9l5 6M21 9l-5 6" />
      ) : (
        <>
          <path d="M15.5 8.5a5 5 0 010 7" />
          <path d="M18.5 6a8.5 8.5 0 010 12" />
        </>
      )}
    </svg>
  );
}

/** Curved golden direction arrows matching refs/03-table-phone.png & 07-table-laptop.png */
function DirectionArrows({
  direction,
  spinKey,
  width,
}: {
  direction: 1 | -1;
  spinKey: number;
  width: number;
}) {
  return (
    <svg
      key={spinKey}
      viewBox="0 0 280 180"
      width={width}
      height={Math.round(width * 0.64)}
      className={`direction-arrows ${direction === -1 ? "ccw" : "cw"} ${spinKey > 0 ? "spin-once" : ""}`}
      aria-hidden="true"
    >
      <path
        d="M42 152 C 4 110, 8 52, 60 22"
        fill="none"
        stroke="#e7aa1d"
        strokeWidth="9"
        strokeLinecap="round"
        opacity="0.9"
      />
      <polygon points="73,14 47,16 60,36" fill="#f7be22" />

      <path
        d="M238 28 C 276 70, 272 128, 220 158"
        fill="none"
        stroke="#e7aa1d"
        strokeWidth="9"
        strokeLinecap="round"
        opacity="0.9"
      />
      <polygon points="207,166 233,164 220,144" fill="#f7be22" />
    </svg>
  );
}

/** Desktop oval coordinates tuned so opponents NEVER hit header, piles, arrows, or hand. */
function getDesktopSeatPositions(count: number, shortLaptop: boolean): Array<{ left: string; top: string }> {
  const topY = shortLaptop ? "11%" : "12%";
  const midY = shortLaptop ? "26%" : "28%";
  const lowY = shortLaptop ? "56%" : "58%";
  switch (count) {
    case 1:
      return [{ left: "50%", top: topY }];
    case 2:
      return [
        { left: "26%", top: "17%" },
        { left: "74%", top: "17%" },
      ];
    case 3:
      return [
        { left: "16%", top: "30%" },
        { left: "50%", top: topY },
        { left: "84%", top: "30%" },
      ];
    case 4:
      return [
        { left: "13%", top: "48%" },
        { left: "28%", top: "16%" },
        { left: "72%", top: "16%" },
        { left: "87%", top: "48%" },
      ];
    case 5:
      return [
        { left: "13%", top: "50%" },
        { left: "21%", top: "20%" },
        { left: "50%", top: topY },
        { left: "79%", top: "20%" },
        { left: "87%", top: "50%" },
      ];
    default: // 6 opponents (7 total players) — matches refs/07-table-laptop.png
      return [
        { left: "11%", top: lowY },
        { left: "17%", top: midY },
        { left: shortLaptop ? "29%" : "32%", top: topY },
        { left: shortLaptop ? "71%" : "68%", top: topY },
        { left: "83%", top: midY },
        { left: "89%", top: lowY },
      ];
  }
}

function OpponentSeat({
  seat,
  isActive,
  timerProgress,
  canCatch,
  onCatch,
  compact,
}: {
  seat: RoomSeatView;
  isActive: boolean;
  timerProgress: number;
  canCatch: boolean;
  onCatch: () => void;
  compact: boolean;
}) {
  const miniCount = Math.min(4, Math.max(0, seat.cardCount));
  const ringR = 27;
  const circumference = 2 * Math.PI * ringR;
  const dashOffset = circumference * (1 - Math.max(0, Math.min(1, timerProgress)));
  const displayName = formatSeatName(seat);

  return (
    <div
      className={[
        "opp-seat",
        isActive ? "is-active" : "",
        seat.finished ? "is-finished" : "",
        seat.unoVulnerable ? "is-vulnerable" : "",
        compact ? "compact" : "",
      ].join(" ")}
    >
      <div className="opp-avatar-wrap">
        {isActive && (
          <svg className="turn-ring-svg" viewBox="0 0 64 64" aria-hidden="true">
            <circle cx="32" cy="32" r={ringR} className="turn-ring-track" />
            <circle
              cx="32"
              cy="32"
              r={ringR}
              className="turn-ring-fill"
              strokeDasharray={circumference}
              strokeDashoffset={dashOffset}
            />
          </svg>
        )}

        <div className="opp-avatar" aria-label={`${displayName}, ${seat.cardCount} cards`}>
          <span>{seat.name.charAt(0).toUpperCase()}</span>
        </div>

        <div className={`opp-count-badge ${seat.finished ? "done" : ""}`}>
          {seat.finished ? `#${seat.finishPlace}` : seat.cardCount}
        </div>

        {!seat.finished && miniCount > 0 && (
          <div className="opp-mini-fan" aria-hidden="true">
            {Array.from({ length: miniCount }, (_, i) => {
              const offset = i - (miniCount - 1) / 2;
              return (
                <div
                  key={i}
                  className="opp-mini-card"
                  style={{
                    transform: `translateX(${offset * 6.5}px) rotate(${offset * 12}deg)`,
                    zIndex: i + 1,
                  }}
                >
                  <span>CC</span>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <div className="opp-name-pill" title={displayName}>
        <span className="opp-name-text">{displayName}</span>
        {seat.botTakeover && <span className="opp-tag">Auto</span>}
        {!seat.connected && !seat.isBot && !seat.botTakeover && (
          <span className="opp-tag off">Off</span>
        )}
        {seat.unoCalled && seat.cardCount === 1 && (
          <span className="opp-tag uno">UNO</span>
        )}
      </div>

      {canCatch && (
        <button type="button" className="opp-catch-btn" onClick={onCatch}>
          CATCH!
        </button>
      )}
    </div>
  );
}

export function GameView({
  room,
  connected,
  reactions,
  serverOffset,
  send,
  onLeave,
}: GameViewProps) {
  const game = room.game;
  const vp = useViewport();
  const isDesktop = vp.w >= 900;
  const isShortLaptop = isDesktop && vp.h <= 680;
  const isTinyPhone = !isDesktop && (vp.w <= 345 || vp.h <= 600);
  const isShortPhone = !isDesktop && vp.h <= 680;

  const [pendingWildCard, setPendingWildCard] = useState<CardModel | null>(null);
  const [showEmoji, setShowEmoji] = useState(false);
  const [muted, setMutedState] = useState(() => isMuted());
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [copied, setCopied] = useState(false);

  const [dealAnim, setDealAnim] = useState(true);
  const [spinKey, setSpinKey] = useState(0);
  const [skipStampKey, setSkipStampKey] = useState(0);
  const [showSkipStamp, setShowSkipStamp] = useState(false);
  const [stackPopKey, setStackPopKey] = useState(0);
  const [newCardIds, setNewCardIds] = useState<Set<string>>(() => new Set());

  const prevTurnRef = useRef<string | null>(null);
  const prevTopIdRef = useRef<string | null>(null);
  const prevPhaseRef = useRef<string | null>(null);
  const prevDirRef = useRef<1 | -1 | null>(null);
  const prevDrawCountRef = useRef<number>(0);
  const prevHandIdsRef = useRef<Set<string> | null>(null);
  const prevRxCountRef = useRef(0);
  const emojiWrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const id = window.setTimeout(() => setDealAnim(false), 380);
    return () => window.clearTimeout(id);
  }, []);

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 100);
    return () => window.clearInterval(id);
  }, []);

  // Dismiss emoji popover on click-outside or Escape
  useEffect(() => {
    if (!showEmoji) return;
    const onPointerDown = (e: PointerEvent) => {
      if (emojiWrapRef.current && !emojiWrapRef.current.contains(e.target as Node)) {
        setShowEmoji(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setShowEmoji(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [showEmoji]);

  // Sound + animation cues (animate ONLY newly drawn cards — no whole-hand flicker!)
  useEffect(() => {
    if (!game) return;

    if (prevTopIdRef.current && prevTopIdRef.current !== game.topCard.id) {
      if (game.topCard.kind === "skip") {
        sfx.skip();
        setSkipStampKey((k) => k + 1);
        setShowSkipStamp(true);
        window.setTimeout(() => setShowSkipStamp(false), 390);
      } else if (game.topCard.kind === "reverse") {
        sfx.reverse();
      } else if (game.topCard.kind === "draw2" || game.topCard.kind === "wild4") {
        sfx.stack();
      } else {
        sfx.playCard();
      }
    }
    prevTopIdRef.current = game.topCard.id;

    if (prevDirRef.current !== null && prevDirRef.current !== game.direction) {
      setSpinKey((k) => k + 1);
    }
    prevDirRef.current = game.direction;

    if (game.pendingDraw > 0 && game.pendingDraw !== prevDrawCountRef.current) {
      setStackPopKey((k) => k + 1);
    }
    prevDrawCountRef.current = game.pendingDraw;

    const currentIds = new Set(game.myHand.map((c) => c.id));
    if (prevHandIdsRef.current) {
      const added = new Set<string>();
      for (const id of currentIds) {
        if (!prevHandIdsRef.current.has(id)) added.add(id);
      }
      if (added.size > 0) {
        setNewCardIds(added);
        const clearId = window.setTimeout(() => setNewCardIds(new Set()), 360);
        prevHandIdsRef.current = currentIds;
        return () => window.clearTimeout(clearId);
      }
    }
    prevHandIdsRef.current = currentIds;
  }, [game?.topCard.id, game?.direction, game?.pendingDraw, game?.myHand]);

  useEffect(() => {
    if (!game) return;
    const myTurn =
      game.phase === "playing" &&
      game.currentPlayerId === room.you.id &&
      !room.you.isSpectator;
    if (myTurn && prevTurnRef.current !== `${game.turnNumber}-${game.currentPlayerId}`) {
      sfx.myTurn();
    }
    prevTurnRef.current = `${game.turnNumber}-${game.currentPlayerId}`;

    if (prevPhaseRef.current === "playing" && game.phase === "finished") {
      sfx.win();
    }
    prevPhaseRef.current = game.phase;
  }, [game?.phase, game?.turnNumber, game?.currentPlayerId, room.you.id, room.you.isSpectator]);

  useEffect(() => {
    if (reactions.length > prevRxCountRef.current) {
      sfx.reaction();
    }
    prevRxCountRef.current = reactions.length;
  }, [reactions.length]);

  useEffect(() => {
    if (!game || game.currentPlayerId !== room.you.id || game.phase !== "playing") {
      setPendingWildCard(null);
    }
  }, [game?.currentPlayerId, game?.phase, game?.turnNumber, room.you.id]);

  const playableSet = useMemo(
    () => new Set(game?.playableCardIds ?? []),
    [game?.playableCardIds]
  );

  if (!game) return null;

  const isMyTurn =
    game.phase === "playing" &&
    game.currentPlayerId === room.you.id &&
    !room.you.isSpectator;
  const mySeat = room.seats.find((s) => s.id === room.you.id);
  const currentSeat = room.seats.find((s) => s.id === game.currentPlayerId);

  const orderedSeats = (() => {
    const order = game.seatOrder
      .map((id) => room.seats.find((s) => s.id === id))
      .filter((s): s is NonNullable<typeof s> => Boolean(s));
    const myIdx = order.findIndex((s) => s.id === room.you.id);
    if (myIdx === -1) return order;
    return [...order.slice(myIdx + 1), ...order.slice(0, myIdx)];
  })();

  const desktopPositions = getDesktopSeatPositions(orderedSeats.length, isShortLaptop);
  const msLeft = game.turnDeadline
    ? Math.max(0, game.turnDeadline - (nowMs + serverOffset))
    : null;
  const secondsLeft = msLeft !== null ? Math.ceil(msLeft / 1000) : null;
  const timerProgress = msLeft !== null ? Math.max(0, Math.min(1, msLeft / 30_000)) : 1;

  // Carefully scaled pile & arrow sizes for every viewport
  const hasTwoPhoneRows = !isDesktop && orderedSeats.length >= 4;
  const pileCardW = isDesktop
    ? isShortLaptop
      ? 84
      : 98
    : isTinyPhone
      ? 54
      : isShortPhone
        ? hasTwoPhoneRows
          ? 64
          : 70
        : 82;
  const arrowWidth = isDesktop
    ? isShortLaptop
      ? 280
      : 320
    : isTinyPhone
      ? 182
      : isShortPhone
        ? hasTwoPhoneRows
          ? 188
          : 236
        : 278;

  const handCount = game.myHand.length;
  const useScrollHand = handCount > 10;

  // Dynamically clamp fanned card width & overlap so 1..10 cards ALWAYS stay inside viewport!
  const handCardW = isDesktop
    ? useScrollHand
      ? 78
      : isShortLaptop
        ? 76
        : 90
    : useScrollHand
      ? isTinyPhone
        ? 58
        : 66
      : isTinyPhone
        ? 56
        : isShortPhone
          ? 62
          : 72;

  const fanAvailW = isDesktop ? Math.min(vp.w - 300, 860) : vp.w - 28;
  const fanStep =
    handCount > 1
      ? Math.max(
          isTinyPhone ? 21 : 24,
          Math.min(handCardW - 10, Math.floor((fanAvailW - handCardW - 16) / (handCount - 1)))
        )
      : handCardW;
  const fanOverlap = fanStep - handCardW;

  const canCallUno =
    game.phase === "playing" &&
    !room.you.isSpectator &&
    mySeat &&
    !mySeat.finished &&
    !mySeat.unoCalled &&
    ((isMyTurn && handCount === 2 && !game.autoEndPending && game.playableCardIds.length > 0) ||
      (handCount === 1 && game.unoVulnerablePlayerId === room.you.id));

  const canVoluntaryDraw =
    isMyTurn &&
    !game.autoEndPending &&
    !game.awaitingColorChoice &&
    game.pendingDraw === 0 &&
    !game.hasDrawnThisTurn &&
    !game.bonusCardId;

  const canTakePenalty =
    isMyTurn &&
    !game.autoEndPending &&
    !game.awaitingColorChoice &&
    game.pendingDraw > 0;

  const canPass =
    isMyTurn &&
    !game.autoEndPending &&
    !game.awaitingColorChoice &&
    (game.hasDrawnThisTurn || Boolean(game.bonusCardId));

  const handleCardClick = (card: CardModel) => {
    if (!isMyTurn || !playableSet.has(card.id)) return;
    if (card.color === "wild") {
      setPendingWildCard(card);
      return;
    }
    send({ type: "play_card", cardId: card.id });
  };

  const handleColorPick = (color: CardColor) => {
    if (pendingWildCard) {
      send({ type: "play_card", cardId: pendingWildCard.id, chosenColor: color });
      setPendingWildCard(null);
    } else if (isMyTurn && game.awaitingColorChoice) {
      send({ type: "choose_color", color });
    }
  };

  const toggleMute = () => {
    const next = !muted;
    setMuted(next);
    setMutedState(next);
  };

  const copyInvite = async () => {
    const url = `${window.location.origin}/?room=${room.code}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      window.prompt("Copy invite link:", url);
    }
  };

  const stackScale = Math.min(1.16, 1 + Math.max(0, game.pendingDraw - 2) * 0.02);
  const stackCardType = game.pendingDrawType === "wild4" ? "+4" : "+2";

  const renderEmojiControl = (alignRight = false) => (
    <div className="emoji-anchor" ref={emojiWrapRef}>
      <button
        type="button"
        className="chunky-btn chunky-gold emoji-square"
        onClick={() => setShowEmoji((v) => !v)}
        aria-label="Send reaction"
        aria-expanded={showEmoji}
      >
        😄
      </button>
      {showEmoji && (
        <div
          className={`emoji-popover ${alignRight ? "right" : "mobile-grid"}`}
          role="menu"
        >
          {ALLOWED_EMOJIS.map((emoji) => (
            <button
              key={emoji}
              type="button"
              className="emoji-item"
              onClick={() => {
                send({ type: "reaction", emoji });
                setShowEmoji(false);
              }}
            >
              {emoji}
            </button>
          ))}
        </div>
      )}
    </div>
  );

  // Split phone opponents into clean flex rows so they NEVER collide with header, piles, or each other!
  const phoneOppCompact = orderedSeats.length >= 4 || isTinyPhone || isShortPhone;
  const phoneRows: RoomSeatView[][] = (() => {
    const n = orderedSeats.length;
    if (n <= 3) return [orderedSeats];
    if (n === 4) return [orderedSeats.slice(1, 3), [orderedSeats[0], orderedSeats[3]]];
    if (n === 5) return [orderedSeats.slice(1, 4), [orderedSeats[0], orderedSeats[4]]];
    // 6 opponents: 2 rows of 3 -> always crisp & balanced
    return [orderedSeats.slice(1, 4), [orderedSeats[0], orderedSeats[4], orderedSeats[5]]];
  })();

  return (
    <div
      className={`game-screen ${isDesktop ? "is-desktop" : "is-phone"} ${isShortLaptop ? "is-short-laptop" : ""} ${isTinyPhone ? "is-tiny-phone" : ""}`}
      data-color={game.currentColor}
    >
      {/* Top chrome HUD */}
      <header className="top-chrome game-chrome">
        <div className="top-chrome-left">
          <button
            type="button"
            className="hud-pill hud-btn"
            onClick={copyInvite}
            title="Copy invite link"
          >
            {copied ? "Copied!" : `Room ${room.code}`}
          </button>
          {secondsLeft !== null && game.phase === "playing" && (
            <div className={`hud-pill timer-hud ${secondsLeft <= 7 ? "urgent" : ""}`}>
              <span aria-hidden="true">⏱</span> {secondsLeft}s
            </div>
          )}
          {room.spectators.length > 0 && (
            <div className="hud-pill spec-hud" title="Spectators watching">
              <span aria-hidden="true">👀</span> {room.spectators.length}
            </div>
          )}
        </div>

        <div className="top-chrome-right">
          <button
            type="button"
            className="icon-circle"
            onClick={toggleMute}
            aria-label={muted ? "Unmute sound" : "Mute sound"}
          >
            <SoundIcon muted={muted} />
          </button>
          <button
            type="button"
            className="icon-circle"
            onClick={onLeave}
            aria-label="Leave game"
          >
            ×
          </button>
        </div>
      </header>

      {!connected && (
        <div className="reconnect-banner" role="status">
          Reconnecting to room...
        </div>
      )}

      <main className="table-stage">
        <div className="oval-table-ring" aria-hidden="true" />

        {/* Desktop: absolute oval arc around table. Phone: flow-based non-overlapping arch! */}
        {isDesktop ? (
          <div className="opponents-oval" aria-label="Opponents">
            {orderedSeats.map((seat, idx) => {
              const pos = desktopPositions[idx] ?? { left: "50%", top: "13%" };
              const seatActive =
                game.phase === "playing" && game.currentPlayerId === seat.id;
              const seatCatchable =
                game.phase === "playing" &&
                !room.you.isSpectator &&
                game.unoVulnerablePlayerId === seat.id &&
                seat.id !== room.you.id;
              return (
                <div
                  key={seat.id}
                  className="opp-anchor"
                  style={{ left: pos.left, top: pos.top }}
                >
                  <OpponentSeat
                    seat={seat}
                    isActive={seatActive}
                    timerProgress={seatActive ? timerProgress : 1}
                    canCatch={seatCatchable}
                    onCatch={() => {
                      sfx.catchUno();
                      send({ type: "catch_uno" });
                    }}
                    compact={isShortLaptop}
                  />
                </div>
              );
            })}
          </div>
        ) : (
          <div className="opponents-phone-band" aria-label="Opponents">
            {phoneRows.map((row, rIdx) => (
              <div
                key={`row-${rIdx}`}
                className={`opp-phone-row ${row.length === 3 && phoneRows.length === 1 ? "is-arch-3" : ""}`}
              >
                {row.map((seat) => {
                  const seatActive =
                    game.phase === "playing" && game.currentPlayerId === seat.id;
                  const seatCatchable =
                    game.phase === "playing" &&
                    !room.you.isSpectator &&
                    game.unoVulnerablePlayerId === seat.id &&
                    seat.id !== room.you.id;
                  return (
                    <OpponentSeat
                      key={seat.id}
                      seat={seat}
                      isActive={seatActive}
                      timerProgress={seatActive ? timerProgress : 1}
                      canCatch={seatCatchable}
                      onCatch={() => {
                        sfx.catchUno();
                        send({ type: "catch_uno" });
                      }}
                      compact={phoneOppCompact}
                    />
                  );
                })}
              </div>
            ))}
          </div>
        )}

        {/* Center piles + direction arrows + color pill + turn/stack banner */}
        <div className="center-cluster">
          <div className="piles-stage">
            <DirectionArrows
              direction={game.direction}
              spinKey={spinKey}
              width={arrowWidth}
            />

            <button
              type="button"
              className={`center-draw-btn ${canVoluntaryDraw ? "can-draw" : ""}`}
              disabled={!canVoluntaryDraw && !canTakePenalty}
              onClick={() => {
                if (canTakePenalty) {
                  sfx.penalty();
                  send({ type: "take_penalty" });
                } else if (canVoluntaryDraw) {
                  sfx.drawCard();
                  send({ type: "draw_card" });
                }
              }}
              aria-label={
                canTakePenalty
                  ? `Take ${game.pendingDraw} cards plus 1 bonus`
                  : `Draw pile (${game.drawPileCount} left)`
              }
            >
              <div className="deck-layer back-2" aria-hidden="true" />
              <div className="deck-layer back-1" aria-hidden="true" />
              <CardBack width={pileCardW} />
              <span className="deck-count-tag">{game.drawPileCount}</span>
            </button>

            <div className="center-discard-wrap">
              <div className="discard-under under-2" aria-hidden="true" />
              <div className="discard-under under-1" aria-hidden="true" />
              <div key={game.topCard.id} className="discard-fly">
                <Card card={game.topCard} width={pileCardW} />
              </div>

              {game.pendingDraw > 0 && (
                <div
                  key={`${stackPopKey}-${game.pendingDraw}`}
                  className="stack-pop-badge"
                  style={{ ["--stack-scale" as string]: stackScale }}
                  role="alert"
                >
                  +{game.pendingDraw}
                </div>
              )}

              {showSkipStamp && (
                <div key={skipStampKey} className="skip-stamp" aria-hidden="true">
                  SKIP!
                </div>
              )}
            </div>
          </div>

          <div
            className="color-status-pill"
            data-color={game.currentColor}
            aria-label={`Current color: ${COLOR_NAME[game.currentColor]}`}
          >
            <ColorShape color={game.currentColor} size="14px" />
            <span>{COLOR_NAME[game.currentColor].toUpperCase()}</span>
          </div>

          <div
            className={`table-banner ${
              game.pendingDraw > 0 && isMyTurn
                ? "stack"
                : isMyTurn
                  ? "mine"
                  : ""
            }`}
          >
            {game.phase === "finished"
              ? "GAME OVER"
              : isMyTurn
                ? game.pendingDraw > 0
                  ? `STACK A ${stackCardType} OR TAKE ${game.pendingDraw}`
                  : game.bonusCardId && !game.autoEndPending
                    ? "PLAY OR KEEP BONUS!"
                    : game.autoEndPending
                      ? "ENDING TURN..."
                      : "YOUR TURN!"
                : `${currentSeat ? formatSeatName(currentSeat) : "..."}'s turn`}
          </div>
        </div>

        {/* Phone action rail */}
        {!isDesktop && (
          <div className="phone-action-rail">
            {room.you.isSpectator || mySeat?.finished ? (
              renderEmojiControl(false)
            ) : canTakePenalty ? (
              <>
                <button
                  type="button"
                  className="chunky-btn chunky-red take-penalty-btn"
                  onClick={() => {
                    sfx.penalty();
                    send({ type: "take_penalty" });
                  }}
                >
                  TAKE {game.pendingDraw}
                </button>
                {renderEmojiControl(false)}
              </>
            ) : canPass ? (
              <>
                <button
                  type="button"
                  className="chunky-btn chunky-blue action-btn-sm"
                  onClick={() => send({ type: "pass_turn" })}
                >
                  {game.bonusCardId ? "KEEP BONUS" : "END TURN"}
                </button>
                {renderEmojiControl(false)}
                {canCallUno && (
                  <button
                    type="button"
                    className="chunky-btn chunky-red action-btn-sm"
                    onClick={() => {
                      sfx.uno();
                      send({ type: "call_uno" });
                    }}
                  >
                    UNO!
                  </button>
                )}
              </>
            ) : (
              <>
                <button
                  type="button"
                  className="chunky-btn chunky-blue action-btn-sm"
                  disabled={!canVoluntaryDraw}
                  onClick={() => {
                    sfx.drawCard();
                    send({ type: "draw_card" });
                  }}
                >
                  DRAW
                </button>
                {renderEmojiControl(false)}
                {canCallUno && (
                  <button
                    type="button"
                    className="chunky-btn chunky-red action-btn-sm"
                    onClick={() => {
                      sfx.uno();
                      send({ type: "call_uno" });
                    }}
                  >
                    UNO!
                  </button>
                )}
              </>
            )}
          </div>
        )}
      </main>

      {/* Bottom Hand Dock */}
      <footer className={`hand-area ${useScrollHand ? "is-scroll" : "is-fan"}`}>
        {isDesktop && !room.you.isSpectator && !mySeat?.finished && (
          <div className="desktop-side-action left">
            {canTakePenalty ? (
              <button
                type="button"
                className="chunky-btn chunky-red action-btn-sm"
                onClick={() => {
                  sfx.penalty();
                  send({ type: "take_penalty" });
                }}
              >
                TAKE {game.pendingDraw}
              </button>
            ) : canPass ? (
              <button
                type="button"
                className="chunky-btn chunky-blue action-btn-sm"
                onClick={() => send({ type: "pass_turn" })}
              >
                {game.bonusCardId ? "KEEP BONUS" : "END TURN"}
              </button>
            ) : (
              <button
                type="button"
                className="chunky-btn chunky-blue action-btn-sm"
                disabled={!canVoluntaryDraw}
                onClick={() => {
                  sfx.drawCard();
                  send({ type: "draw_card" });
                }}
              >
                DRAW
              </button>
            )}
          </div>
        )}

        {room.you.isSpectator ? (
          <div className="hand-status-note">
            Spectating — you&apos;ll join automatically next game!
          </div>
        ) : mySeat?.finished ? (
          <div className="hand-status-note">
            You finished #{mySeat.finishPlace}! Watching the rest of the round...
          </div>
        ) : useScrollHand ? (
          <div className="hand-scroll-track" aria-label={`Your hand (${handCount} cards)`}>
            {game.myHand.map((card, idx) => {
              const isPlayable = isMyTurn && playableSet.has(card.id);
              const isBonus = game.bonusCardId === card.id;
              const isNew = newCardIds.has(card.id);
              return (
                <button
                  key={card.id}
                  type="button"
                  className={[
                    "hand-card-slot",
                    "scroll-slot",
                    isPlayable ? "is-playable" : isMyTurn ? "is-dim" : "",
                    isBonus ? "is-bonus" : "",
                    dealAnim ? "deal-in" : isNew ? "draw-in" : "",
                  ].join(" ")}
                  style={{
                    zIndex: isPlayable ? 30 + idx : idx + 1,
                    animationDelay: dealAnim ? `${Math.min(idx * 25, 220)}ms` : undefined,
                  }}
                  disabled={!isPlayable}
                  onClick={() => handleCardClick(card)}
                >
                  {isBonus && <span className="bonus-badge">BONUS</span>}
                  <Card card={card} width={handCardW} />
                </button>
              );
            })}
          </div>
        ) : (
          <div
            className="hand-fan-track"
            aria-label={`Your hand (${handCount} cards)`}
          >
            {game.myHand.map((card, idx) => {
              const isPlayable = isMyTurn && playableSet.has(card.id);
              const isBonus = game.bonusCardId === card.id;
              const isNew = newCardIds.has(card.id);
              const center = (handCount - 1) / 2;
              const offset = idx - center;
              const maxAngle = isDesktop ? (handCount <= 4 ? 8 : 16) : handCount <= 4 ? 7 : 11;
              const angle = handCount > 1 ? (offset / Math.max(center, 1)) * maxAngle : 0;
              const arcDrop =
                Math.pow(Math.abs(offset), 1.5) *
                (isDesktop ? (isShortLaptop ? 2.1 : 3) : isTinyPhone ? 1.4 : 2.1);
              const lift = isPlayable ? (isDesktop ? -20 : isTinyPhone ? -12 : -16) : 0;

              return (
                <button
                  key={card.id}
                  type="button"
                  className={[
                    "hand-card-slot",
                    "fan-slot",
                    isPlayable ? "is-playable" : isMyTurn ? "is-dim" : "",
                    isBonus ? "is-bonus" : "",
                    dealAnim ? "deal-in" : isNew ? "draw-in" : "",
                  ].join(" ")}
                  style={{
                    marginLeft: idx === 0 ? 0 : `${fanOverlap}px`,
                    zIndex: isPlayable ? 25 + idx : idx + 1,
                    transform: `translateY(${arcDrop + lift}px) rotate(${angle}deg)`,
                    animationDelay: dealAnim ? `${idx * 24}ms` : undefined,
                  }}
                  disabled={!isPlayable}
                  onClick={() => handleCardClick(card)}
                >
                  {isBonus && <span className="bonus-badge">BONUS</span>}
                  <Card card={card} width={handCardW} />
                </button>
              );
            })}
          </div>
        )}

        {isDesktop && !room.you.isSpectator && !mySeat?.finished && (
          <div className="desktop-side-action right">
            {canCallUno && (
              <button
                type="button"
                className="chunky-btn chunky-red action-btn-sm"
                onClick={() => {
                  sfx.uno();
                  send({ type: "call_uno" });
                }}
              >
                UNO!
              </button>
            )}
            {renderEmojiControl(true)}
          </div>
        )}
      </footer>

      {/* Floating emoji reactions */}
      <div className="reactions-layer" aria-hidden="true">
        {reactions.map((rx, idx) => (
          <div
            key={rx.id}
            className="reaction-bubble"
            style={{ left: `${14 + ((idx * 19) % 68)}%` }}
          >
            <span className="rx-emoji">{rx.emoji}</span>
            <span>{rx.playerName}</span>
          </div>
        ))}
      </div>

      {/* Wild / +4 Color Picker */}
      {(pendingWildCard || (isMyTurn && game.awaitingColorChoice)) && (
        <ColorPicker
          title="PICK A COLOR"
          onPick={handleColorPick}
          onCancel={pendingWildCard ? () => setPendingWildCard(null) : undefined}
        />
      )}

      {/* Results screen */}
      {game.phase === "finished" && (
        <ResultsModal
          room={room}
          onRematch={() => send({ type: "rematch" })}
          onLobby={() => send({ type: "return_to_lobby" })}
          onLeave={onLeave}
        />
      )}
    </div>
  );
}
