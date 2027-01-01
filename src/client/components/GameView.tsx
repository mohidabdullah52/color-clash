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
  size,
}: {
  direction: 1 | -1;
  spinKey: number;
  size: number;
}) {
  return (
    <svg
      key={spinKey}
      viewBox="0 0 260 200"
      width={size}
      height={Math.round(size * 0.77)}
      className={`direction-arrows ${direction === -1 ? "ccw" : "cw"} ${spinKey > 0 ? "spin-once" : ""}`}
      aria-hidden="true"
    >
      {/* Left curved arrow sweeping upward widely around piles */}
      <path
        d="M42 168 C 2 118, 4 54, 58 20"
        fill="none"
        stroke="#e7aa1d"
        strokeWidth="9.5"
        strokeLinecap="round"
        opacity="0.92"
      />
      <polygon points="72,11 45,14 59,36" fill="#f7be22" />

      {/* Right curved arrow sweeping downward widely around piles */}
      <path
        d="M218 32 C 258 82, 256 146, 202 180"
        fill="none"
        stroke="#e7aa1d"
        strokeWidth="9.5"
        strokeLinecap="round"
        opacity="0.92"
      />
      <polygon points="188,189 215,186 201,164" fill="#f7be22" />
    </svg>
  );
}

/** Position each opponent cleanly around the oval table (no overlap at 360x640, 390x844, 1280x720). */
function getSeatPositions(count: number, isDesktop: boolean): Array<{ left: string; top: string }> {
  if (count <= 0) return [];
  if (isDesktop) {
    switch (count) {
      case 1:
        return [{ left: "50%", top: "14%" }];
      case 2:
        return [
          { left: "26%", top: "18%" },
          { left: "74%", top: "18%" },
        ];
      case 3:
        return [
          { left: "16%", top: "30%" },
          { left: "50%", top: "14%" },
          { left: "84%", top: "30%" },
        ];
      case 4:
        return [
          { left: "14%", top: "48%" },
          { left: "30%", top: "16%" },
          { left: "70%", top: "16%" },
          { left: "86%", top: "48%" },
        ];
      case 5:
        return [
          { left: "14%", top: "50%" },
          { left: "22%", top: "20%" },
          { left: "50%", top: "13%" },
          { left: "78%", top: "20%" },
          { left: "86%", top: "50%" },
        ];
      default: // 6 opponents (7 total players) — matches refs/07-table-laptop.png
        return [
          { left: "13%", top: "62%" },
          { left: "19%", top: "28%" },
          { left: "37%", top: "14%" },
          { left: "63%", top: "14%" },
          { left: "81%", top: "28%" },
          { left: "87%", top: "62%" },
        ];
    }
  }

  // Phone portrait (360x640, 390x844) — clean upper arc with zero pile overlap
  switch (count) {
    case 1:
      return [{ left: "50%", top: "10%" }];
    case 2:
      return [
        { left: "24%", top: "15%" },
        { left: "76%", top: "15%" },
      ];
    case 3: // matches refs/03-table-phone.png
      return [
        { left: "16%", top: "23%" },
        { left: "50%", top: "8%" },
        { left: "84%", top: "23%" },
      ];
    case 4:
      return [
        { left: "15%", top: "26%" },
        { left: "34%", top: "8%" },
        { left: "66%", top: "8%" },
        { left: "85%", top: "26%" },
      ];
    case 5:
      return [
        { left: "13%", top: "28%" },
        { left: "25%", top: "11%" },
        { left: "50%", top: "6%" },
        { left: "75%", top: "11%" },
        { left: "87%", top: "28%" },
      ];
    default: // 6 opponents on phone (clean staggered rim above center piles)
      return [
        { left: "12%", top: "48%" },
        { left: "15%", top: "22%" },
        { left: "38%", top: "7%" },
        { left: "62%", top: "7%" },
        { left: "85%", top: "22%" },
        { left: "88%", top: "48%" },
      ];
  }
}

/** Avatar component with mini fanned card backs + count badge + draining green turn ring. */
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
  timerProgress: number; // 0..1 remaining
  canCatch: boolean;
  onCatch: () => void;
  compact: boolean;
}) {
  const miniCount = Math.min(4, Math.max(0, seat.cardCount));
  const ringR = 27;
  const circumference = 2 * Math.PI * ringR;
  const dashOffset = circumference * (1 - Math.max(0, Math.min(1, timerProgress)));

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

        <div className="opp-avatar" aria-label={`${seat.name}, ${seat.cardCount} cards`}>
          <span>{seat.name.charAt(0).toUpperCase()}</span>
        </div>

        {/* Red count badge (or green finish rank) */}
        <div className={`opp-count-badge ${seat.finished ? "done" : ""}`}>
          {seat.finished ? `#${seat.finishPlace}` : seat.cardCount}
        </div>

        {/* Fanned mini card backs tucked under avatar */}
        {!seat.finished && miniCount > 0 && (
          <div className="opp-mini-fan" aria-hidden="true">
            {Array.from({ length: miniCount }, (_, i) => {
              const offset = i - (miniCount - 1) / 2;
              return (
                <div
                  key={i}
                  className="opp-mini-card"
                  style={{
                    transform: `translateX(${offset * 7}px) rotate(${offset * 12}deg)`,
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

      <div className="opp-name-pill">
        <span>
          {seat.name}
          {seat.isBot && !seat.name.toLowerCase().includes("bot") ? " bot" : ""}
        </span>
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
  const isTinyPhone = vp.w <= 375 && vp.h <= 680;

  const [pendingWildCard, setPendingWildCard] = useState<CardModel | null>(null);
  const [showEmoji, setShowEmoji] = useState(false);
  const [muted, setMutedState] = useState(() => isMuted());
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [copied, setCopied] = useState(false);

  // Animation states (short < 400ms, never block input)
  const [dealAnim, setDealAnim] = useState(true);
  const [spinKey, setSpinKey] = useState(0);
  const [skipStampKey, setSkipStampKey] = useState(0);
  const [showSkipStamp, setShowSkipStamp] = useState(false);
  const [drawFlyKey, setDrawFlyKey] = useState(0);
  const [stackPopKey, setStackPopKey] = useState(0);

  const prevTurnRef = useRef<string | null>(null);
  const prevTopIdRef = useRef<string | null>(null);
  const prevPhaseRef = useRef<string | null>(null);
  const prevDirRef = useRef<1 | -1 | null>(null);
  const prevDrawCountRef = useRef<number>(0);
  const prevHandLenRef = useRef<number>(0);
  const prevRxCountRef = useRef(0);

  // Clear initial deal animation after 380ms
  useEffect(() => {
    const id = window.setTimeout(() => setDealAnim(false), 380);
    return () => window.clearTimeout(id);
  }, []);

  // Tick timer smoothly every 100ms for draining ring
  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 100);
    return () => window.clearInterval(id);
  }, []);

  // Sound + animation cues on state transitions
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

    if (prevHandLenRef.current > 0 && game.myHand.length > prevHandLenRef.current) {
      setDrawFlyKey((k) => k + 1);
    }
    prevHandLenRef.current = game.myHand.length;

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
  }, [game, room.you.id, room.you.isSpectator]);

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

  const seatPositions = getSeatPositions(orderedSeats.length, isDesktop);
  const msLeft = game.turnDeadline
    ? Math.max(0, game.turnDeadline - (nowMs + serverOffset))
    : null;
  const secondsLeft = msLeft !== null ? Math.ceil(msLeft / 1000) : null;
  const timerProgress = msLeft !== null ? Math.max(0, Math.min(1, msLeft / 30_000)) : 1;

  // Responsive card dimensions matching refs
  const pileCardW = isDesktop ? 106 : isTinyPhone ? 74 : 84;
  const arrowSize = isDesktop ? 390 : isTinyPhone ? 270 : 318;
  const handCount = game.myHand.length;
  const useScrollHand = handCount > 10;
  const handCardW = isDesktop
    ? useScrollHand
      ? 80
      : 94
    : isTinyPhone
      ? useScrollHand
        ? 66
        : 72
      : useScrollHand
        ? 72
        : 78;

  const canCallUno =
    game.phase === "playing" &&
    !room.you.isSpectator &&
    mySeat &&
    !mySeat.finished &&
    !mySeat.unoCalled &&
    ((isMyTurn && handCount === 2) ||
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

  const stackScale = Math.min(1.25, 1 + Math.max(0, game.pendingDraw - 2) * 0.035);
  const stackCardType = game.pendingDrawType === "wild4" ? "+4" : "+2";

  return (
    <div
      className={`game-screen ${isDesktop ? "is-desktop" : "is-phone"}`}
      data-color={game.currentColor}
    >
      {/* Top chrome HUD matching refs/03-table-phone.png & 07-table-laptop.png */}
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

      {/* Oval table stage with opponents arranged around the rim */}
      <main className="table-stage">
        <div className="oval-table-ring" aria-hidden="true" />

        {/* Opponents around the oval */}
        <div className="opponents-oval" aria-label="Opponents">
          {orderedSeats.map((seat, idx) => {
            const pos = seatPositions[idx] ?? { left: "50%", top: "14%" };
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
                  compact={!isDesktop && orderedSeats.length >= 5}
                />
              </div>
            );
          })}
        </div>

        {/* Center piles + direction arrows + color pill */}
        <div className="center-cluster">
          <div className="piles-stage">
            <DirectionArrows
              direction={game.direction}
              spinKey={spinKey}
              size={arrowSize}
            />

            {/* Draw Pile */}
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

            {/* Discard Pile */}
            <div className="center-discard-wrap">
              <div className="discard-under under-2" aria-hidden="true" />
              <div className="discard-under under-1" aria-hidden="true" />
              <div key={game.topCard.id} className="discard-fly">
                <Card card={game.topCard} width={pileCardW} />
              </div>

              {/* Popping +N stack counter (refs/04-draw-stack.png) */}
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

              {/* Skip stamp animation */}
              {showSkipStamp && (
                <div key={skipStampKey} className="skip-stamp" aria-hidden="true">
                  SKIP!
                </div>
              )}
            </div>
          </div>

          {/* Current color indicator pill */}
          {game.pendingDraw === 0 && (
            <div
              className="color-status-pill"
              data-color={game.currentColor}
              aria-label={`Current color: ${COLOR_NAME[game.currentColor]}`}
            >
              <ColorShape color={game.currentColor} size="15px" />
              <span>{COLOR_NAME[game.currentColor].toUpperCase()}</span>
            </div>
          )}

          {/* Turn / stack prompt text */}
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
                : `${currentSeat?.name ?? "..."}'s turn`}
          </div>
        </div>

        {/* Phone / Draw-stack action buttons */}
        {!isDesktop && (
          <div className="phone-action-rail">
            {canTakePenalty ? (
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
            ) : canPass ? (
              <>
                <button
                  type="button"
                  className="chunky-btn chunky-blue action-btn-sm"
                  onClick={() => send({ type: "pass_turn" })}
                >
                  {game.bonusCardId ? "KEEP BONUS" : "END TURN"}
                </button>
                <div className="emoji-anchor">
                  <button
                    type="button"
                    className="chunky-btn chunky-gold emoji-square"
                    onClick={() => setShowEmoji((v) => !v)}
                    aria-label="Send reaction"
                  >
                    😄
                  </button>
                  {showEmoji && (
                    <div className="emoji-popover" role="menu">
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

                <div className="emoji-anchor">
                  <button
                    type="button"
                    className="chunky-btn chunky-gold emoji-square"
                    onClick={() => setShowEmoji((v) => !v)}
                    aria-label="Send reaction"
                  >
                    😄
                  </button>
                  {showEmoji && (
                    <div className="emoji-popover" role="menu">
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

      {/* Bottom Hand Dock (fanned arc <= 10 cards, horizontal scroll > 10 cards) */}
      <footer className={`hand-area ${useScrollHand ? "is-scroll" : "is-fan"}`}>
        {/* Desktop left button beside hand (refs/07-table-laptop.png) */}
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

        {/* Hand cards */}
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
              return (
                <button
                  key={card.id}
                  type="button"
                  className={[
                    "hand-card-slot",
                    "scroll-slot",
                    isPlayable ? "is-playable" : isMyTurn ? "is-dim" : "",
                    isBonus ? "is-bonus" : "",
                    dealAnim ? "deal-in" : "",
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
            key={`fan-${drawFlyKey > 0 ? "draw" : "base"}`}
            aria-label={`Your hand (${handCount} cards)`}
          >
            {game.myHand.map((card, idx) => {
              const isPlayable = isMyTurn && playableSet.has(card.id);
              const isBonus = game.bonusCardId === card.id;
              const center = (handCount - 1) / 2;
              const offset = idx - center;
              const maxAngle = handCount <= 4 ? 10 : isDesktop ? 22 : 18;
              const angle = handCount > 1 ? (offset / Math.max(center, 1)) * maxAngle : 0;
              const arcDrop = Math.pow(Math.abs(offset), 1.65) * (isDesktop ? 5 : 4.2);
              const lift = isPlayable ? (isDesktop ? -26 : -22) : 0;
              const overlap =
                handCount <= 4
                  ? -8
                  : isDesktop
                    ? -22
                    : Math.min(-18, -Math.round((handCount - 3) * 6.5));

              return (
                <button
                  key={card.id}
                  type="button"
                  className={[
                    "hand-card-slot",
                    "fan-slot",
                    isPlayable ? "is-playable" : isMyTurn ? "is-dim" : "",
                    isBonus ? "is-bonus" : "",
                    dealAnim ? "deal-in" : "",
                  ].join(" ")}
                  style={{
                    marginLeft: idx === 0 ? 0 : `${overlap}px`,
                    zIndex: isPlayable ? 25 + idx : idx + 1,
                    transform: `translateY(${arcDrop + lift}px) rotate(${angle}deg)`,
                    animationDelay: dealAnim ? `${idx * 28}ms` : undefined,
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

        {/* Desktop right buttons beside hand */}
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
            <div className="emoji-anchor">
              <button
                type="button"
                className="chunky-btn chunky-gold emoji-square"
                onClick={() => setShowEmoji((v) => !v)}
                aria-label="Send reaction"
              >
                😄
              </button>
              {showEmoji && (
                <div className="emoji-popover right" role="menu">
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
          onLobby={onLeave}
        />
      )}
    </div>
  );
}
