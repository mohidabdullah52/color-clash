import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Card as CardModel, CardColor, GameEvent } from "../../shared/engine";
import {
  ALLOWED_EMOJIS,
  type ClientMessage,
  type ReactionMessage,
  type RoomSeatView,
  type RoomStateView,
} from "../../shared/protocol";
import { isMuted, setMuted, sfx } from "../audio";
import {
  animateDeal,
  animateDrawSingle,
  animatePenaltyStack,
  animatePlayCard,
  animatePopupText,
  animateReshuffle,
  animateSkipStamp,
  animateWildBurst,
  cancelAllAnims,
  getRectCenter,
  isReducedMotion,
  popBadge,
  shakeElement,
  spawnConfettiBurst,
  spinArrows,
  type AnimHandles,
} from "../cardAnimations";
import { Card, CardBack, COLOR_NAME, ColorShape } from "./Card";
import { ColorPicker } from "./ColorPicker";
import { ResultsModal } from "./ResultsModal";

interface GameViewProps {
  room: RoomStateView;
  connected: boolean;
  errorSeq: number;
  reactions: ReactionMessage[];
  serverOffset: number;
  send: (msg: ClientMessage) => void;
  onLeave: () => void;
}

interface QueuedBatch {
  seq: number;
  events: GameEvent[];
  topCard: CardModel;
  direction: 1 | -1;
  handSize: number;
  seatOrder: string[];
  pendingDraw: number;
  newMyCardIds: string[];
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
    <svg
      viewBox="0 0 24 24"
      width="18"
      height="18"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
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
  width,
  svgRef,
}: {
  direction: 1 | -1;
  width: number;
  svgRef?: (el: SVGSVGElement | null) => void;
}) {
  return (
    <svg
      ref={svgRef}
      viewBox="0 0 280 180"
      width={width}
      height={Math.round(width * 0.64)}
      className={`direction-arrows ${direction === -1 ? "ccw" : "cw"}`}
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
function getDesktopSeatPositions(
  count: number,
  shortLaptop: boolean
): Array<{ left: string; top: string }> {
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
    default:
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
  avatarRef,
  badgeRef,
}: {
  seat: RoomSeatView;
  isActive: boolean;
  timerProgress: number;
  canCatch: boolean;
  onCatch: () => void;
  compact: boolean;
  avatarRef?: (el: HTMLDivElement | null) => void;
  badgeRef?: (el: HTMLDivElement | null) => void;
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

        <div
          ref={avatarRef}
          className="opp-avatar"
          aria-label={`${displayName}, ${seat.cardCount} cards`}
        >
          <span>{seat.name.charAt(0).toUpperCase()}</span>
        </div>

        <div
          ref={badgeRef}
          className={`opp-count-badge ${seat.finished ? "done" : ""}`}
        >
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
  errorSeq,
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
  const [pendingCardId, setPendingCardId] = useState<string | null>(null);
  const [showEmoji, setShowEmoji] = useState(false);
  const [muted, setMutedState] = useState(() => isMuted());
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [copied, setCopied] = useState(false);
  const [actionCue, setActionCue] = useState<{
    key: number;
    text: string;
    tone: "draw" | "warn" | "info";
  } | null>(null);

  // DOM refs for WAAPI animations (never trigger React re-renders per frame)
  const tableStageRef = useRef<HTMLElement | null>(null);
  const drawPileRef = useRef<HTMLButtonElement | null>(null);
  const discardWrapRef = useRef<HTMLDivElement | null>(null);
  const discardCardRef = useRef<HTMLDivElement | null>(null);
  const stackBadgeRef = useRef<HTMLDivElement | null>(null);
  const arrowsRef = useRef<SVGSVGElement | null>(null);
  const handAreaRef = useRef<HTMLElement | null>(null);
  const fxOverlayRef = useRef<HTMLDivElement | null>(null);
  const emojiWrapRef = useRef<HTMLDivElement | null>(null);

  const seatAvatarRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const seatBadgeRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const handSlotRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const lastClickOriginRef = useRef<{ x: number; y: number } | null>(null);

  // Animation queue + reconnect/visibility guard
  const activeAnimsRef = useRef<Set<Animation>>(new Set());
  const queueRef = useRef<QueuedBatch[]>([]);
  const drainingRef = useRef(false);
  const lastEventSeqRef = useRef<number | null>(null);
  const prevConnectedRef = useRef(connected);
  const prevHandIdsRef = useRef<Set<string> | null>(null);
  const prevTurnRef = useRef<string | null>(null);
  const prevPhaseRef = useRef<string | null>(null);
  const prevRxCountRef = useRef(0);
  const prevErrorSeqRef = useRef(errorSeq);
  const cueSeqRef = useRef(0);
  const cueTimerRef = useRef<number | null>(null);
  const pendingTimerRef = useRef<number | null>(null);
  const roomRef = useRef(room);
  roomRef.current = room;

  const getHandles = useCallback((): AnimHandles | null => {
    if (!fxOverlayRef.current) return null;
    return { overlay: fxOverlayRef.current, active: activeAnimsRef.current };
  }, []);

  const showCue = useCallback((text: string, tone: "draw" | "warn" | "info") => {
    if (cueTimerRef.current) window.clearTimeout(cueTimerRef.current);
    setActionCue({ key: ++cueSeqRef.current, text, tone });
    cueTimerRef.current = window.setTimeout(() => {
      setActionCue(null);
      cueTimerRef.current = null;
    }, 2200);
  }, []);

  const flushAnimations = useCallback(() => {
    queueRef.current.length = 0;
    const h = getHandles();
    if (h) cancelAllAnims(h);
  }, [getHandles]);

  // Clear queued/active animations on unmount or tab hidden
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState !== "visible") {
        flushAnimations();
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      flushAnimations();
      if (cueTimerRef.current) window.clearTimeout(cueTimerRef.current);
      if (pendingTimerRef.current) window.clearTimeout(pendingTimerRef.current);
    };
  }, [flushAnimations]);

  // Return optimistically disabled card immediately if the server rejects the move
  useEffect(() => {
    if (errorSeq !== prevErrorSeqRef.current) {
      prevErrorSeqRef.current = errorSeq;
      if (pendingCardId) {
        const el = handSlotRefs.current.get(pendingCardId) ?? null;
        setPendingCardId(null);
        if (pendingTimerRef.current) {
          window.clearTimeout(pendingTimerRef.current);
          pendingTimerRef.current = null;
        }
        shakeElement(el, 7, 260, activeAnimsRef.current);
      }
    }
  }, [errorSeq, pendingCardId]);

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

  // Drain event queue sequentially in strict server order
  const drainQueue = useCallback(async () => {
    if (drainingRef.current) return;
    drainingRef.current = true;
    try {
      while (queueRef.current.length > 0) {
        if (document.visibilityState !== "visible") {
          flushAnimations();
          break;
        }
        const batch = queueRef.current.shift()!;
        const handles = getHandles();
        if (!handles) continue;

        const r = roomRef.current;
        const myId = r.you.id;
        const nameOf = (id?: string) => {
          if (!id) return "Someone";
          if (id === myId) return "You";
          const s = r.seats.find((x) => x.id === id);
          return s ? formatSeatName(s) : "Someone";
        };
        const deckPt = getRectCenter(drawPileRef.current);
        const discardPt = getRectCenter(discardWrapRef.current);
        const handPt = getRectCenter(handAreaRef.current);
        const discardRect = discardWrapRef.current?.getBoundingClientRect();
        const cardW = discardRect && discardRect.width > 0 ? Math.round(discardRect.width) : 82;
        const targetForPlayer = (id?: string) => {
          if (!id) return null;
          return id === myId ? handPt : getRectCenter(seatAvatarRefs.current.get(id));
        };

        for (const evt of batch.events) {
          if (document.visibilityState !== "visible") {
            flushAnimations();
            break;
          }

          if (evt.type === "game_started" && deckPt && discardPt) {
            const slots = (r.game?.myHand ?? [])
              .map((c) => handSlotRefs.current.get(c.id))
              .filter((el): el is HTMLButtonElement => Boolean(el));
            const underEls = Array.from(
              discardWrapRef.current?.querySelectorAll<HTMLElement>(".discard-under") ?? []
            );
            await animateDeal(handles, {
              deckPt,
              discardPt,
              seatOrder: batch.seatOrder,
              handSize: batch.handSize,
              myId,
              targetForPlayer,
              badgeForPlayer: (id) => seatBadgeRefs.current.get(id) ?? null,
              getLiveSeatCount: (id) => {
                const s = roomRef.current.seats.find((x) => x.id === id);
                return s && !s.finished ? s.cardCount : null;
              },
              cardWidth: cardW,
              discardEl: discardWrapRef.current,
              discardUnderEls: underEls,
              handSlotEls: slots,
              openingCardEl: discardCardRef.current,
            });
            continue;
          }

          if (evt.type === "deck_reshuffled" && discardPt && deckPt) {
            showCue("Deck reshuffled!", "info");
            await animateReshuffle(handles, discardPt, deckPt, cardW);
            continue;
          }

          if (evt.type === "fresh_deck_added") {
            showCue("Fresh deck added!", "info");
            continue;
          }

          if (evt.type === "card_played" && discardPt) {
            const isMe = evt.playerId === myId;
            const fromPt = isMe
              ? lastClickOriginRef.current ?? handPt
              : targetForPlayer(evt.playerId);
            if (isMe) lastClickOriginRef.current = null;

            const kind = evt.card?.kind;
            if (kind === "skip") sfx.skip();
            else if (kind === "reverse") sfx.reverse();
            else if (kind === "draw2" || kind === "wild4") sfx.stack();
            else sfx.playCard();

            if (fromPt) {
              if (discardCardRef.current && !isReducedMotion()) {
                discardCardRef.current.style.opacity = "0";
              }
              await animatePlayCard(handles, {
                isMe,
                fromPt,
                toPt: discardPt,
                width: cardW,
                faceCardEl: discardCardRef.current,
                discardWrapEl: discardWrapRef.current,
              });
              if (discardCardRef.current) discardCardRef.current.style.opacity = "";
            }

            // +2 / +4 stack pop & table shake on +4
            if (kind === "draw2" || kind === "wild4") {
              popBadge(stackBadgeRef.current, 1.48, 300, handles.active);
              if (kind === "wild4") {
                shakeElement(tableStageRef.current, 9, 420, handles.active);
              }
            }

            // Wild chosen color burst immediately if color came with card_played
            if (evt.color && discardPt) {
              animateWildBurst(handles, discardPt, evt.color);
            }
            continue;
          }

          if (evt.type === "color_chosen" && evt.color && discardPt) {
            await animateWildBurst(handles, discardPt, evt.color);
            continue;
          }

          if (evt.type === "direction_reversed") {
            spinArrows(arrowsRef.current, batch.direction, handles.active);
            continue;
          }

          if (evt.type === "player_skipped") {
            const targetPt = targetForPlayer(evt.targetId);
            if (targetPt) {
              await animateSkipStamp(handles, targetPt);
            }
            continue;
          }

          if (evt.type === "card_drawn" && deckPt) {
            const isMe = evt.playerId === myId;
            const toPt = isMe && batch.newMyCardIds.length > 0
              ? getRectCenter(handSlotRefs.current.get(batch.newMyCardIds[0])) ?? handPt
              : targetForPlayer(evt.playerId);
            const faceEl =
              isMe && batch.newMyCardIds.length > 0
                ? handSlotRefs.current.get(batch.newMyCardIds[0]) ?? null
                : null;
            if (faceEl && !isReducedMotion()) faceEl.style.opacity = "0";
            showCue(isMe ? "You drew 1 card" : `${nameOf(evt.playerId)} drew 1 card`, "draw");
            if (toPt) {
              await animateDrawSingle(handles, {
                isMe,
                deckPt,
                toPt,
                width: cardW,
                faceCardEl: faceEl,
                opponentBadgeEl: !isMe && evt.playerId ? seatBadgeRefs.current.get(evt.playerId) ?? null : null,
              });
            }
            if (faceEl) {
              faceEl.style.opacity = "";
              faceEl.animate([{ opacity: 0.3 }, { opacity: 1 }], { duration: 260 });
            }
            continue;
          }

          if (evt.type === "penalty_taken" && deckPt) {
            const isMe = evt.playerId === myId;
            const toPt = targetForPlayer(evt.playerId);
            const count = evt.count ?? 0;
            const wasSkipped = evt.skipped === true;
            showCue(
              isMe
                ? wasSkipped
                  ? `You drew +${count} — skipped!`
                  : `You drew +${count} — play or skip!`
                : wasSkipped
                  ? `${nameOf(evt.playerId)} drew +${count} — skipped!`
                  : `${nameOf(evt.playerId)} drew +${count}`,
              "warn"
            );
            if (toPt) {
              await animatePenaltyStack(handles, {
                isMe,
                deckPt,
                toPt,
                width: cardW,
                penaltyCount: count,
                includeBonus: false,
                opponentBadgeEl: !isMe && evt.playerId ? seatBadgeRefs.current.get(evt.playerId) ?? null : null,
              });
            }
            continue;
          }

          if (evt.type === "uno_called") {
            sfx.uno();
            animatePopupText(handles, "UNO!", "uno", 1000);
            continue;
          }

          if (evt.type === "uno_caught" && deckPt) {
            sfx.catchUno();
            const isMe = evt.targetId === myId;
            const toPt = targetForPlayer(evt.targetId);
            showCue(
              isMe
                ? `Caught by ${nameOf(evt.playerId)}! +2`
                : `${nameOf(evt.playerId)} caught ${nameOf(evt.targetId)}! +2`,
              "warn"
            );
            animatePopupText(handles, "CAUGHT! +2", "catch", 1100);
            if (toPt) {
              await animatePenaltyStack(handles, {
                isMe,
                deckPt,
                toPt,
                width: cardW,
                penaltyCount: evt.count ?? 2,
                includeBonus: false,
                opponentBadgeEl: !isMe && evt.targetId ? seatBadgeRefs.current.get(evt.targetId) ?? null : null,
              });
            }
            continue;
          }

          if (evt.type === "player_finished") {
            sfx.win();
            const place = evt.place ?? 1;
            const label = evt.playerId === myId ? `YOU FINISHED #${place}!` : `#${place} ${nameOf(evt.playerId).toUpperCase()}!`;
            spawnConfettiBurst(handles, 32);
            await animatePopupText(handles, label, "win", 1150);
            continue;
          }

          if (evt.type === "game_finished") {
            spawnConfettiBurst(handles, 44);
          }
        }
      }
    } finally {
      drainingRef.current = false;
    }
  }, [flushAnimations, getHandles, showCue]);

  // Enqueue explicit server events ONLY when strictly advancing eventSeq while connected & visible
  useEffect(() => {
    if (!game) return;

    const currentIds = new Set(game.myHand.map((c) => c.id));
    const addedIds: string[] = [];
    if (prevHandIdsRef.current) {
      for (const id of currentIds) {
        if (!prevHandIdsRef.current.has(id)) addedIds.push(id);
      }
    }
    prevHandIdsRef.current = currentIds;

    const reconnected = !prevConnectedRef.current && connected;
    prevConnectedRef.current = connected;

    // Release optimistic card disable whenever server state advances
    if (lastEventSeqRef.current !== null && game.eventSeq !== lastEventSeqRef.current) {
      setPendingCardId(null);
      if (pendingTimerRef.current) {
        window.clearTimeout(pendingTimerRef.current);
        pendingTimerRef.current = null;
      }
    }

    // Reconnect / tab hidden: jump straight to current state, never replay old animations!
    if (!connected || reconnected || document.visibilityState !== "visible") {
      flushAnimations();
      lastEventSeqRef.current = game.eventSeq;
      return;
    }

    // First mount: play Deal ONLY if brand new game started on turn 1; otherwise jump to live state
    if (lastEventSeqRef.current === null) {
      lastEventSeqRef.current = game.eventSeq;
      if (game.turnNumber === 1 && game.lastEvents.some((e) => e.type === "game_started")) {
        queueRef.current.push({
          seq: game.eventSeq,
          events: game.lastEvents,
          topCard: game.topCard,
          direction: game.direction,
          handSize: game.handSize,
          seatOrder: game.seatOrder,
          pendingDraw: game.pendingDraw,
          newMyCardIds: addedIds,
        });
        window.requestAnimationFrame(() => void drainQueue());
      }
      return;
    }

    // Only animate strictly newer event sequences
    if (game.eventSeq > lastEventSeqRef.current) {
      lastEventSeqRef.current = game.eventSeq;
      if (game.lastEvents.length > 0) {
        queueRef.current.push({
          seq: game.eventSeq,
          events: game.lastEvents,
          topCard: game.topCard,
          direction: game.direction,
          handSize: game.handSize,
          seatOrder: game.seatOrder,
          pendingDraw: game.pendingDraw,
          newMyCardIds: addedIds,
        });
        // Keep queue bounded if browser lagged heavily
        if (queueRef.current.length > 4) {
          queueRef.current.splice(0, queueRef.current.length - 4);
        }
        window.requestAnimationFrame(() => void drainQueue());
      }
    }
  }, [game?.eventSeq, game?.myHand, connected, drainQueue, flushAnimations]);

  // Turn chime & win sound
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
      ? 210
      : 236
    : isTinyPhone
      ? 142
      : isShortPhone
        ? hasTwoPhoneRows
          ? 150
          : 178
        : 204;

  const handCount = game.myHand.length;
  const useScrollHand = handCount > 10;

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

  const startOptimisticLock = (cardId: string) => {
    setPendingCardId(cardId);
    if (pendingTimerRef.current) window.clearTimeout(pendingTimerRef.current);
    // Safety fallback if socket drops before server replies
    pendingTimerRef.current = window.setTimeout(() => {
      setPendingCardId(null);
      pendingTimerRef.current = null;
    }, 1500);
  };

  const handleCardClick = (card: CardModel, el: HTMLButtonElement | null) => {
    const isPlayable = isMyTurn && playableSet.has(card.id);
    if (!isPlayable) {
      // Tactile shake when tapping an unplayable card — never sends to server
      shakeElement(el, 6, 220, activeAnimsRef.current);
      return;
    }
    if (pendingCardId) return;
    lastClickOriginRef.current = getRectCenter(el);
    if (card.color === "wild") {
      setPendingWildCard(card);
      return;
    }
    startOptimisticLock(card.id);
    send({ type: "play_card", cardId: card.id });
  };

  const handleColorPick = (color: CardColor) => {
    if (pendingCardId) return;
    if (pendingWildCard) {
      startOptimisticLock(pendingWildCard.id);
      send({ type: "play_card", cardId: pendingWildCard.id, chosenColor: color });
      setPendingWildCard(null);
    } else if (isMyTurn && game.awaitingColorChoice) {
      startOptimisticLock("color_choice");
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

  const stackScale = Math.min(1.18, 1 + Math.max(0, game.pendingDraw - 2) * 0.025);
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

  const phoneOppCompact = orderedSeats.length >= 4 || isTinyPhone || isShortPhone;
  const phoneRows: RoomSeatView[][] = (() => {
    const n = orderedSeats.length;
    if (n <= 3) return [orderedSeats];
    if (n === 4) return [orderedSeats.slice(1, 3), [orderedSeats[0], orderedSeats[3]]];
    if (n === 5) return [orderedSeats.slice(1, 4), [orderedSeats[0], orderedSeats[4]]];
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

      <main ref={tableStageRef} className="table-stage">
        <div className="oval-table-ring" aria-hidden="true" />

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
                    avatarRef={(el) => {
                      if (el) seatAvatarRefs.current.set(seat.id, el);
                      else seatAvatarRefs.current.delete(seat.id);
                    }}
                    badgeRef={(el) => {
                      if (el) seatBadgeRefs.current.set(seat.id, el);
                      else seatBadgeRefs.current.delete(seat.id);
                    }}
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
                      avatarRef={(el) => {
                        if (el) seatAvatarRefs.current.set(seat.id, el);
                        else seatAvatarRefs.current.delete(seat.id);
                      }}
                      badgeRef={(el) => {
                        if (el) seatBadgeRefs.current.set(seat.id, el);
                        else seatBadgeRefs.current.delete(seat.id);
                      }}
                    />
                  );
                })}
              </div>
            ))}
          </div>
        )}

        {/* Center piles + draw deck offset to the side + direction arrows around discard */}
        <div className="center-cluster">
          <div className="piles-stage">
            <button
              ref={drawPileRef}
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
                  ? game.pendingDrawType === "draw2"
                    ? `Take ${game.pendingDraw} cards (turn skipped)`
                    : `Take ${game.pendingDraw} cards (keep your turn)`
                  : `Draw pile (${game.drawPileCount} left)`
              }
            >
              <div className="deck-layer back-2" aria-hidden="true" />
              <div className="deck-layer back-1" aria-hidden="true" />
              <CardBack width={pileCardW} />
              <span className="deck-count-tag">{game.drawPileCount}</span>
            </button>

            <div ref={discardWrapRef} className="center-discard-wrap">
              <DirectionArrows
                direction={game.direction}
                width={arrowWidth}
                svgRef={(el) => {
                  arrowsRef.current = el;
                }}
              />
              <div className="discard-under under-2" aria-hidden="true" />
              <div className="discard-under under-1" aria-hidden="true" />
              <div ref={discardCardRef} className="discard-top-card">
                <Card card={game.topCard} width={pileCardW} />
              </div>

              {game.pendingDraw > 0 && (
                <div
                  ref={stackBadgeRef}
                  className="stack-pop-badge"
                  style={{ ["--stack-scale" as string]: stackScale }}
                  role="alert"
                >
                  +{game.pendingDraw}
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

          {actionCue && (
            <div
              key={actionCue.key}
              className={`action-cue-pill tone-${actionCue.tone}`}
              role="status"
              aria-live="polite"
            >
              {actionCue.text}
            </div>
          )}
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
                  {game.bonusCardId ? "KEEP BONUS" : "SKIP"}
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
      <footer ref={handAreaRef} className={`hand-area ${useScrollHand ? "is-scroll" : "is-fan"}`}>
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
                {game.bonusCardId ? "KEEP BONUS" : "SKIP"}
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
              const isPending = pendingCardId === card.id;
              const isBonus = game.bonusCardId === card.id;
              return (
                <button
                  key={card.id}
                  ref={(el) => {
                    if (el) handSlotRefs.current.set(card.id, el);
                    else handSlotRefs.current.delete(card.id);
                  }}
                  type="button"
                  className={[
                    "hand-card-slot",
                    "scroll-slot",
                    isPlayable ? "is-playable" : isMyTurn ? "is-dim" : "",
                    isPending ? "is-pending" : "",
                    isBonus ? "is-bonus" : "",
                  ].join(" ")}
                  style={{ zIndex: isPlayable ? 30 + idx : idx + 1 }}
                  aria-disabled={!isPlayable || isPending}
                  disabled={isPending}
                  onClick={(e) => handleCardClick(card, e.currentTarget)}
                >
                  {isBonus && <span className="bonus-badge">BONUS</span>}
                  <Card card={card} width={handCardW} />
                </button>
              );
            })}
          </div>
        ) : (
          <div className="hand-fan-track" aria-label={`Your hand (${handCount} cards)`}>
            {game.myHand.map((card, idx) => {
              const isPlayable = isMyTurn && playableSet.has(card.id);
              const isPending = pendingCardId === card.id;
              const isBonus = game.bonusCardId === card.id;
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
                  ref={(el) => {
                    if (el) handSlotRefs.current.set(card.id, el);
                    else handSlotRefs.current.delete(card.id);
                  }}
                  type="button"
                  className={[
                    "hand-card-slot",
                    "fan-slot",
                    isPlayable ? "is-playable" : isMyTurn ? "is-dim" : "",
                    isPending ? "is-pending" : "",
                    isBonus ? "is-bonus" : "",
                  ].join(" ")}
                  style={{
                    marginLeft: idx === 0 ? 0 : `${fanOverlap}px`,
                    zIndex: isPlayable ? 25 + idx : idx + 1,
                    transform: `translateY(${arcDrop + lift}px) rotate(${angle}deg)`,
                  }}
                  aria-disabled={!isPlayable || isPending}
                  disabled={isPending}
                  onClick={(e) => handleCardClick(card, e.currentTarget)}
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

      {/* Imperative Web Animations API overlay (transform & opacity only, non-blocking) */}
      <div ref={fxOverlayRef} className="fx-overlay" aria-hidden="true" />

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
          onCancel={
            pendingWildCard
              ? () => {
                  lastClickOriginRef.current = null;
                  setPendingWildCard(null);
                }
              : undefined
          }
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
