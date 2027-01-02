import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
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
  getElementAngle,
  getRectCenter,
  popBadge,
  shakeElement,
  spawnConfettiBurst,
  spinArrows,
  type AnimHandles,
} from "../cardAnimations";
import {
  cardTilt,
  dur,
  getMotionSpeed,
  MOTION,
  setMotionSpeed,
  type MotionSpeed,
} from "../motion";
import {
  buildSnapState,
  commitColor,
  commitDirection,
  commitMyCard,
  commitOpeningCard,
  commitPlayedCard,
  commitReshuffle,
  commitTurn,
  PresentationStore,
  removeMyCard,
  reserveMyCard,
  stepDrawPile,
  stepSeatCount,
} from "../presentation";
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
  room: RoomStateView;
  events: GameEvent[];
  addedCards: CardModel[];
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
        opacity="0.92"
      />
      <polygon points="73,14 47,16 60,36" fill="#f7be22" />

      <path
        d="M238 28 C 276 70, 272 128, 220 158"
        fill="none"
        stroke="#e7aa1d"
        strokeWidth="9"
        strokeLinecap="round"
        opacity="0.92"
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
  displayCount,
  isActive,
  timerProgress,
  timerUrgency,
  canCatch,
  onCatch,
  compact,
  avatarRef,
  badgeRef,
}: {
  seat: RoomSeatView;
  displayCount: number;
  isActive: boolean;
  timerProgress: number;
  timerUrgency: "normal" | "warn" | "urgent";
  canCatch: boolean;
  onCatch: () => void;
  compact: boolean;
  avatarRef?: (el: HTMLDivElement | null) => void;
  badgeRef?: (el: HTMLDivElement | null) => void;
}) {
  const miniCount = seat.finished ? 0 : Math.min(4, Math.max(0, displayCount));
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
          <svg
            className={`turn-ring-svg urgency-${timerUrgency}`}
            viewBox="0 0 64 64"
            aria-hidden="true"
          >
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
          aria-label={`${displayName}, ${displayCount} cards`}
        >
          <span>{seat.name.charAt(0).toUpperCase()}</span>
        </div>

        <div
          ref={badgeRef}
          className={`opp-count-badge ${seat.finished ? "done" : ""}`}
        >
          {seat.finished ? `#${seat.finishPlace}` : displayCount}
        </div>

        {!seat.finished && miniCount > 0 && (
          <div className="opp-mini-fan" aria-hidden="true">
            {Array.from({ length: miniCount }, (_, i) => {
              const offset = i - (miniCount - 1) / 2;
              const isFront = i === miniCount - 1;
              return (
                <div
                  key={i}
                  className={`opp-mini-card ${isFront ? "is-front" : ""}`}
                  style={{
                    transform: `translateX(${offset * 6.5}px) rotate(${offset * 12}deg)`,
                    zIndex: i + 1,
                  }}
                >
                  {isFront && <div className="opp-mini-diamond" />}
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
        {seat.unoCalled && displayCount === 1 && (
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
  const [motionSpeed, setMotionSpeedState] = useState<MotionSpeed>(() => getMotionSpeed());
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [copied, setCopied] = useState(false);
  const [actionCue, setActionCue] = useState<{
    key: number;
    text: string;
    tone: "draw" | "warn" | "info";
  } | null>(null);

  // Presentation store: separates displayed state (hand, counts, discard history, turn) from live server state
  const storeRef = useRef<PresentationStore | null>(null);
  if (!storeRef.current) {
    const store = new PresentationStore();
    if (
      room.game &&
      connected &&
      typeof document !== "undefined" &&
      document.visibilityState === "visible" &&
      room.game.turnNumber === 1 &&
      room.game.lastEvents.some((e) => e.type === "game_started")
    ) {
      store.beginDeal(room);
    } else {
      store.snap(room);
    }
    storeRef.current = store;
  }
  const store = storeRef.current;
  const presented = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const view = presented ?? buildSnapState(room);

  // DOM refs for WAAPI animations (zero React re-renders per frame)
  const tableStageRef = useRef<HTMLElement | null>(null);
  const drawPileRef = useRef<HTMLButtonElement | null>(null);
  const discardWrapRef = useRef<HTMLDivElement | null>(null);
  const discardCardRef = useRef<HTMLDivElement | null>(null);
  const stackBadgeRef = useRef<HTMLDivElement | null>(null);
  const arrowsRef = useRef<SVGSVGElement | null>(null);
  const handAreaRef = useRef<HTMLElement | null>(null);
  const handScrollRef = useRef<HTMLDivElement | null>(null);
  const fxOverlayRef = useRef<HTMLDivElement | null>(null);
  const emojiWrapRef = useRef<HTMLDivElement | null>(null);

  const seatAvatarRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const seatBadgeRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const handSlotRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const lastClickRef = useRef<{ pt: { x: number; y: number }; angle: number } | null>(null);

  // Animation queue + abort/reconnect/visibility guards
  const activeAnimsRef = useRef<Set<Animation>>(new Set());
  const abortRef = useRef<AbortController | null>(null);
  const queueRef = useRef<QueuedBatch[]>([]);
  const drainingRef = useRef(false);
  const lastEventSeqRef = useRef<number | null>(null);
  const prevConnectedRef = useRef(connected);
  const prevHandMapRef = useRef<Map<string, CardModel> | null>(null);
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

  const flushAnimations = useCallback(
    (snapToLive = true) => {
      abortRef.current?.abort();
      abortRef.current = null;
      queueRef.current.length = 0;
      const h = getHandles();
      if (h) cancelAllAnims(h);
      if (snapToLive) {
        store.snap(roomRef.current);
      }
    },
    [getHandles, store]
  );

  // Clear queued/active animations on unmount or tab hidden
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState !== "visible") {
        flushAnimations(true);
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      flushAnimations(false);
      if (cueTimerRef.current) window.clearTimeout(cueTimerRef.current);
      if (pendingTimerRef.current) window.clearTimeout(pendingTimerRef.current);
    };
  }, [flushAnimations]);

  // Shake & unlock optimistically disabled card immediately if the server rejects the move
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
        store.snap(roomRef.current);
        sfx.invalidTap();
        shakeElement(el, 7, dur(MOTION.invalidShake), activeAnimsRef.current);
      }
    }
  }, [errorSeq, pendingCardId, store]);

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

  // Drain event queue sequentially in strict server order, committing presentation state at each landing beat
  const drainQueue = useCallback(async () => {
    if (drainingRef.current) return;
    drainingRef.current = true;
    const controller = new AbortController();
    abortRef.current = controller;
    const { signal } = controller;

    try {
      while (queueRef.current.length > 0 && !signal.aborted) {
        if (document.visibilityState !== "visible") {
          flushAnimations(true);
          break;
        }
        const batch = queueRef.current.shift()!;
        const handles = getHandles();
        if (!handles) {
          store.snap(batch.room);
          continue;
        }

        const batchGame = batch.room.game;
        if (!batchGame) {
          store.snap(batch.room);
          continue;
        }

        const myId = batch.room.you.id;
        const nameOf = (id?: string) => {
          if (!id) return "Someone";
          if (id === myId) return "You";
          const s = batch.room.seats.find((x) => x.id === id);
          return s ? formatSeatName(s) : "Someone";
        };
        const targetForPlayer = (id?: string) => {
          if (!id) return null;
          return id === myId
            ? getRectCenter(handAreaRef.current)
            : getRectCenter(seatAvatarRefs.current.get(id));
        };
        const measurePiles = () => {
          const deckPt = getRectCenter(drawPileRef.current);
          const discardPt = getRectCenter(discardWrapRef.current);
          const discardRect = discardWrapRef.current?.getBoundingClientRect();
          const pileW = discardRect && discardRect.width > 0 ? Math.round(discardRect.width) : 82;
          const handRect = handSlotRefs.current.values().next().value?.getBoundingClientRect();
          const handW = handRect && handRect.width > 0 ? Math.round(handRect.width) : Math.max(58, pileW - 10);
          return { deckPt, discardPt, pileW, handW };
        };

        // Track remaining draws in this batch so reshuffle ticks deck count to pre-draw total accurately
        let pendingDrawsInBatch = 0;
        for (const e of batch.events) {
          if (e.type === "card_drawn") pendingDrawsInBatch += 1;
          else if (e.type === "penalty_taken" || e.type === "uno_caught") pendingDrawsInBatch += e.count ?? 0;
        }
        let addedCursor = 0;

        for (const evt of batch.events) {
          if (signal.aborted || document.visibilityState !== "visible") break;
          const { deckPt, discardPt, pileW, handW } = measurePiles();

          if (evt.type === "game_started" && deckPt && discardPt) {
            store.beginDeal(batch.room);
            await animateDeal(handles, {
              deckEl: drawPileRef.current,
              deckPt,
              discardPt,
              seatOrder: batchGame.seatOrder,
              handSize: batchGame.handSize,
              myId,
              myHand: batchGame.myHand,
              openingCard: batchGame.topCard,
              openingColor: batchGame.currentColor,
              pileCardWidth: pileW,
              handCardWidth: handW,
              targetForPlayer,
              getMySlotEl: (cardId) => handSlotRefs.current.get(cardId) ?? null,
              getOppBadgeEl: (id) => seatBadgeRefs.current.get(id) ?? null,
              getDiscardCardEl: () => discardCardRef.current,
              onReserveMyCard: (card) =>
                store.update((p) => reserveMyCard(p, card, batchGame.myHand)),
              onCommitMyCard: (cardId) =>
                store.update((p) => commitMyCard(p, cardId, undefined, batchGame.myHand)),
              onStepOpponent: (seatId) => store.update((p) => stepSeatCount(p, seatId, 1)),
              onStepDeck: (delta) => store.update((p) => stepDrawPile(p, delta)),
              onCommitOpeningCard: () =>
                store.update((p) =>
                  commitOpeningCard(
                    p,
                    batchGame.topCard,
                    batchGame.currentColor,
                    batchGame.currentPlayerId,
                    batchGame.drawPileCount
                  )
                ),
              signal,
            });
            continue;
          }

          if (evt.type === "deck_reshuffled" && discardPt && deckPt) {
            showCue("Deck reshuffled!", "info");
            const preDrawTarget = batchGame.drawPileCount + pendingDrawsInBatch;
            await animateReshuffle(
              handles,
              discardPt,
              deckPt,
              pileW,
              () => store.update((p) => commitReshuffle(p, preDrawTarget)),
              signal
            );
            continue;
          }

          if (evt.type === "fresh_deck_added") {
            showCue("Fresh deck added!", "info");
            continue;
          }

          if (evt.type === "card_played" && evt.card && discardPt) {
            const playedCard = evt.card;
            const isMe = evt.playerId === myId;
            const clickInfo = isMe ? lastClickRef.current : null;
            if (isMe) lastClickRef.current = null;

            const fromPt =
              clickInfo?.pt ??
              (isMe ? getRectCenter(handAreaRef.current) : targetForPlayer(evt.playerId));
            const fromAngle = clickInfo?.angle ?? (isMe ? -4 : -14);

            // Lift out of my hand / decrement opponent seat immediately at launch
            if (isMe) {
              store.update((p) => removeMyCard(p, playedCard.id));
            } else if (evt.playerId) {
              store.update((p) => stepSeatCount(p, evt.playerId!, -1));
            }

            const kind = playedCard.kind;
            if (kind === "skip") sfx.skip();
            else if (kind === "reverse") sfx.reverse();
            else if (kind === "draw2" || kind === "wild4") sfx.stack();
            else sfx.playCard();

            const commitCard = () => {
              const nextPending =
                kind === "draw2" || kind === "wild4" ? batchGame.pendingDraw : 0;
              const nextType =
                kind === "draw2" || kind === "wild4" ? batchGame.pendingDrawType : null;
              store.update((p) =>
                commitPlayedCard(p, playedCard, {
                  color: evt.color ?? (playedCard.color !== "wild" ? playedCard.color : playedCard.chosenColor),
                  pendingDraw: nextPending,
                  pendingDrawType: nextType,
                })
              );
            };

            if (fromPt) {
              await animatePlayCard(handles, {
                card: playedCard,
                isMe,
                fromPt,
                fromAngle,
                toPt: discardPt,
                width: pileW,
                discardWrapEl: discardWrapRef.current,
                onLand: commitCard,
                signal,
              });
            } else {
              commitCard();
            }

            // +2 / +4 stack pop & table shake on +4
            if (kind === "draw2" || kind === "wild4") {
              popBadge(stackBadgeRef.current, 1.48, dur(300), handles.active);
              if (kind === "wild4") {
                shakeElement(tableStageRef.current, 9, dur(MOTION.tableShake), handles.active);
              }
            }

            if (evt.color && discardPt && !signal.aborted) {
              void animateWildBurst(handles, discardPt, evt.color, signal);
            }
            continue;
          }

          if (evt.type === "color_chosen" && evt.color && discardPt) {
            store.update((p) => commitColor(p, evt.color!));
            await animateWildBurst(handles, discardPt, evt.color, signal);
            continue;
          }

          if (evt.type === "direction_reversed") {
            store.update((p) => commitDirection(p, batchGame.direction));
            spinArrows(arrowsRef.current, batchGame.direction, handles.active);
            continue;
          }

          if (evt.type === "player_skipped") {
            const targetPt = targetForPlayer(evt.targetId);
            if (targetPt) {
              await animateSkipStamp(handles, targetPt, signal);
            }
            continue;
          }

          if (evt.type === "card_drawn" && deckPt) {
            pendingDrawsInBatch = Math.max(0, pendingDrawsInBatch - 1);
            const isMe = evt.playerId === myId;
            const drawnCard = isMe ? batch.addedCards[addedCursor++] : undefined;
            const fallbackToPt = targetForPlayer(evt.playerId);

            // Step deck count down immediately as the card leaves
            store.update((p) => stepDrawPile(p, -1));
            showCue(isMe ? "You drew 1 card" : `${nameOf(evt.playerId)} drew 1 card`, "draw");

            if (fallbackToPt) {
              // Ensure newly drawn card in a >10 scroll hand stays smoothly visible
              if (isMe && drawnCard && handScrollRef.current) {
                const slot = handSlotRefs.current.get(drawnCard.id);
                if (slot) slot.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "center" });
              }
              await animateDrawSingle(handles, {
                isMe,
                card: drawnCard,
                deckPt,
                fallbackToPt,
                width: isMe ? handW : pileW,
                getMySlotEl: drawnCard
                  ? () => handSlotRefs.current.get(drawnCard.id) ?? null
                  : undefined,
                getOpponentBadgeEl:
                  !isMe && evt.playerId ? () => seatBadgeRefs.current.get(evt.playerId!) ?? null : undefined,
                onReserve:
                  isMe && drawnCard
                    ? () => store.update((p) => reserveMyCard(p, drawnCard, batchGame.myHand))
                    : undefined,
                onLand: () => {
                  if (isMe && drawnCard) {
                    store.update((p) => commitMyCard(p, drawnCard.id, drawnCard, batchGame.myHand));
                  } else if (!isMe && evt.playerId) {
                    store.update((p) => stepSeatCount(p, evt.playerId!, 1));
                  }
                },
                signal,
              });
            }
            continue;
          }

          if (evt.type === "penalty_taken" && deckPt) {
            const count = evt.count ?? 0;
            pendingDrawsInBatch = Math.max(0, pendingDrawsInBatch - count);
            const isMe = evt.playerId === myId;
            const toPt = targetForPlayer(evt.playerId);
            const wasSkipped = evt.skipped === true;
            const mySlice = isMe ? batch.addedCards.slice(addedCursor, addedCursor + count) : [];
            if (isMe) addedCursor += mySlice.length;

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

            // Reset pending stack badge cleanly as penalty begins draining
            store.update((p) => commitTurn(p, p.currentPlayerId ?? batchGame.currentPlayerId, 0, null));

            if (toPt && count > 0) {
              await animatePenaltyStack(handles, {
                isMe,
                deckPt,
                toPt,
                pileCardWidth: pileW,
                handCardWidth: handW,
                penaltyCount: count,
                myAddedCards: mySlice,
                includeBonus: false,
                getMySlotEl: (id) => handSlotRefs.current.get(id) ?? null,
                getOpponentBadgeEl:
                  !isMe && evt.playerId ? () => seatBadgeRefs.current.get(evt.playerId!) ?? null : undefined,
                onReserveMyCard: (card) =>
                  store.update((p) => reserveMyCard(p, card, batchGame.myHand)),
                onCommitMyCard: (cardId) =>
                  store.update((p) => commitMyCard(p, cardId, undefined, batchGame.myHand)),
                onStepOpponent:
                  !isMe && evt.playerId
                    ? () => store.update((p) => stepSeatCount(p, evt.playerId!, 1))
                    : undefined,
                onStepDeck: (delta) => store.update((p) => stepDrawPile(p, delta)),
                signal,
              });
            }
            continue;
          }

          if (evt.type === "uno_called") {
            sfx.uno();
            void animatePopupText(handles, "UNO!", "uno", dur(MOTION.popupUno), signal);
            continue;
          }

          if (evt.type === "uno_caught" && deckPt) {
            sfx.catchUno();
            const count = evt.count ?? 2;
            pendingDrawsInBatch = Math.max(0, pendingDrawsInBatch - count);
            const isMe = evt.targetId === myId;
            const toPt = targetForPlayer(evt.targetId);
            const mySlice = isMe ? batch.addedCards.slice(addedCursor, addedCursor + count) : [];
            if (isMe) addedCursor += mySlice.length;

            showCue(
              isMe
                ? `Caught by ${nameOf(evt.playerId)}! +${count}`
                : `${nameOf(evt.playerId)} caught ${nameOf(evt.targetId)}! +${count}`,
              "warn"
            );
            void animatePopupText(handles, `CAUGHT! +${count}`, "catch", dur(MOTION.popupCatch), signal);
            if (toPt) {
              await animatePenaltyStack(handles, {
                isMe,
                deckPt,
                toPt,
                pileCardWidth: pileW,
                handCardWidth: handW,
                penaltyCount: count,
                myAddedCards: mySlice,
                includeBonus: false,
                getMySlotEl: (id) => handSlotRefs.current.get(id) ?? null,
                getOpponentBadgeEl:
                  !isMe && evt.targetId ? () => seatBadgeRefs.current.get(evt.targetId!) ?? null : undefined,
                onReserveMyCard: (card) =>
                  store.update((p) => reserveMyCard(p, card, batchGame.myHand)),
                onCommitMyCard: (cardId) =>
                  store.update((p) => commitMyCard(p, cardId, undefined, batchGame.myHand)),
                onStepOpponent:
                  !isMe && evt.targetId
                    ? () => store.update((p) => stepSeatCount(p, evt.targetId!, 1))
                    : undefined,
                onStepDeck: (delta) => store.update((p) => stepDrawPile(p, delta)),
                signal,
              });
            }
            continue;
          }

          if (evt.type === "player_finished") {
            sfx.win();
            const place = evt.place ?? 1;
            const label =
              evt.playerId === myId
                ? `YOU FINISHED #${place}!`
                : `#${place} ${nameOf(evt.playerId).toUpperCase()}!`;
            spawnConfettiBurst(handles, 34);
            await animatePopupText(handles, label, "win", dur(MOTION.popupWin), signal);
            continue;
          }

          if (evt.type === "game_finished") {
            spawnConfettiBurst(handles, 46);
          }
        }

        // Hand off turn cleanly after this batch completes
        if (!signal.aborted) {
          store.update((p) =>
            commitTurn(p, batchGame.currentPlayerId, batchGame.pendingDraw, batchGame.pendingDrawType)
          );
        }
      }

      // Invariant: once queue drains cleanly, displayed state strictly matches authoritative server state
      if (!signal.aborted) {
        store.snap(roomRef.current);
      }
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      drainingRef.current = false;
    }
  }, [flushAnimations, getHandles, store, showCue]);

  // Enqueue explicit server events strictly by eventSeq while connected & visible
  useEffect(() => {
    if (!game) return;

    const currentMap = new Map<string, CardModel>();
    for (const c of game.myHand) currentMap.set(c.id, c);
    const addedCards: CardModel[] = [];
    if (prevHandMapRef.current) {
      for (const c of game.myHand) {
        if (!prevHandMapRef.current.has(c.id)) addedCards.push(c);
      }
    }
    prevHandMapRef.current = currentMap;

    const reconnected = !prevConnectedRef.current && connected;
    prevConnectedRef.current = connected;

    // Release optimistic card lock whenever server state advances
    if (lastEventSeqRef.current !== null && game.eventSeq !== lastEventSeqRef.current) {
      setPendingCardId(null);
      if (pendingTimerRef.current) {
        window.clearTimeout(pendingTimerRef.current);
        pendingTimerRef.current = null;
      }
    }

    // Reconnect or background tab: snap straight to live server state, never replay old animations!
    if (!connected || reconnected || document.visibilityState !== "visible") {
      flushAnimations(true);
      lastEventSeqRef.current = game.eventSeq;
      return;
    }

    // First mount: animate Deal ONLY for a brand-new game on turn 1
    if (lastEventSeqRef.current === null) {
      lastEventSeqRef.current = game.eventSeq;
      if (game.turnNumber === 1 && game.lastEvents.some((e) => e.type === "game_started")) {
        store.beginDeal(room);
        queueRef.current.push({
          seq: game.eventSeq,
          room,
          events: game.lastEvents,
          addedCards,
        });
        window.requestAnimationFrame(() => void drainQueue());
      } else {
        store.snap(room);
      }
      return;
    }

    // Only animate strictly newer event sequences
    if (game.eventSeq > lastEventSeqRef.current) {
      lastEventSeqRef.current = game.eventSeq;
      if (game.lastEvents.length > 0) {
        queueRef.current.push({
          seq: game.eventSeq,
          room,
          events: game.lastEvents,
          addedCards,
        });
        if (queueRef.current.length > 4) {
          queueRef.current.splice(0, queueRef.current.length - 4);
        }
        window.requestAnimationFrame(() => void drainQueue());
      } else if (!drainingRef.current) {
        store.snap(room);
      }
    } else if (!drainingRef.current && queueRef.current.length === 0) {
      // Keep non-event updates (e.g., player connect/disconnect tags) in sync
      store.snap(room);
    }
  }, [game?.eventSeq, game?.myHand, connected, drainQueue, flushAnimations, room, store]);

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

  const incomingSet = useMemo(
    () => new Set(view.incomingCardIds),
    [view.incomingCardIds]
  );

  if (!game) return null;

  // Live legality drives clicks; displayed `view` drives smooth visuals
  const isMyTurnLive =
    game.phase === "playing" &&
    game.currentPlayerId === room.you.id &&
    !room.you.isSpectator;
  const isMyTurnShown =
    !view.isDealing &&
    game.phase === "playing" &&
    view.currentPlayerId === room.you.id &&
    !room.you.isSpectator;

  const mySeat = room.seats.find((s) => s.id === room.you.id);
  const shownCurrentSeat = room.seats.find((s) => s.id === view.currentPlayerId);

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
  const timerUrgency: "normal" | "warn" | "urgent" =
    secondsLeft === null ? "normal" : secondsLeft <= 5 ? "urgent" : secondsLeft <= 10 ? "warn" : "normal";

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
  const deckCardW = vp.w < 520 ? Math.max(46, Math.round(pileCardW * 0.72)) : pileCardW;
  const hasSideOpps = isDesktop && orderedSeats.length >= 3;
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

  const displayedHand = view.myHand;
  const handCount = displayedHand.length;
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
    ((isMyTurnLive && game.myHand.length === 2 && !game.autoEndPending && game.playableCardIds.length > 0) ||
      (game.myHand.length === 1 && game.unoVulnerablePlayerId === room.you.id));

  const canVoluntaryDraw =
    isMyTurnLive &&
    !game.autoEndPending &&
    !game.awaitingColorChoice &&
    game.pendingDraw === 0 &&
    !game.hasDrawnThisTurn &&
    !game.bonusCardId;

  const canTakePenalty =
    isMyTurnLive &&
    !game.autoEndPending &&
    !game.awaitingColorChoice &&
    game.pendingDraw > 0;

  const canPass =
    isMyTurnLive &&
    !game.autoEndPending &&
    !game.awaitingColorChoice &&
    (game.hasDrawnThisTurn || Boolean(game.bonusCardId));

  // If the user acts while an animation is finishing, settle cleanly so input always feels instant
  const preemptIfBusy = () => {
    if (drainingRef.current || queueRef.current.length > 0) {
      flushAnimations(true);
    }
  };

  const startOptimisticLock = (cardId: string) => {
    setPendingCardId(cardId);
    if (pendingTimerRef.current) window.clearTimeout(pendingTimerRef.current);
    pendingTimerRef.current = window.setTimeout(() => {
      setPendingCardId(null);
      pendingTimerRef.current = null;
    }, 1500);
  };

  const handleCardClick = (card: CardModel, el: HTMLButtonElement | null) => {
    if (incomingSet.has(card.id)) return;
    const isPlayable = isMyTurnLive && playableSet.has(card.id);
    if (!isPlayable) {
      sfx.invalidTap();
      shakeElement(el, 6, dur(MOTION.invalidShake), activeAnimsRef.current);
      return;
    }
    if (pendingCardId) return;
    preemptIfBusy();
    const pt = getRectCenter(el);
    if (pt) {
      lastClickRef.current = { pt, angle: getElementAngle(el) };
    }
    if (card.color === "wild") {
      setPendingWildCard(card);
      return;
    }
    startOptimisticLock(card.id);
    send({ type: "play_card", cardId: card.id });
  };

  const handleColorPick = (color: CardColor) => {
    if (pendingCardId) return;
    preemptIfBusy();
    if (pendingWildCard) {
      startOptimisticLock(pendingWildCard.id);
      send({ type: "play_card", cardId: pendingWildCard.id, chosenColor: color });
      setPendingWildCard(null);
    } else if (isMyTurnLive && game.awaitingColorChoice) {
      startOptimisticLock("color_choice");
      send({ type: "choose_color", color });
    }
  };

  const toggleMute = () => {
    const next = !muted;
    setMuted(next);
    setMutedState(next);
  };

  const toggleSpeed = () => {
    const next: MotionSpeed = motionSpeed === "relaxed" ? "snappy" : "relaxed";
    setMotionSpeed(next);
    setMotionSpeedState(next);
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

  const stackScale = Math.min(1.18, 1 + Math.max(0, view.pendingDraw - 2) * 0.025);
  const stackCardType = (view.pendingDrawType ?? game.pendingDrawType) === "wild4" ? "+4" : "+2";

  // Dynamic deck thickness layers based on displayed drawPileCount
  const deckLayerCount =
    view.drawPileCount <= 1
      ? 0
      : view.drawPileCount <= 15
        ? 1
        : view.drawPileCount <= 40
          ? 2
          : view.drawPileCount <= 70
            ? 3
            : 4;

  // Real discard pile history (max 3 under-cards + top card; empty while dealing)
  const topDiscard = view.discardStack.length > 0 ? view.discardStack[view.discardStack.length - 1] : null;
  const underDiscardCards = view.discardStack.length > 1 ? view.discardStack.slice(0, -1) : [];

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
      className={`game-screen ${isDesktop ? "is-desktop" : "is-phone"} ${isShortLaptop ? "is-short-laptop" : ""} ${isTinyPhone ? "is-tiny-phone" : ""} ${hasSideOpps ? "has-side-opps" : ""} ${view.pendingDraw > 0 ? "has-stack-danger" : ""}`}
      data-color={view.currentColor ?? "none"}
    >
      {/* Smooth ambient color-reactive glow behind the oval */}
      <div className="ambient-color-aura" aria-hidden="true" />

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
          {secondsLeft !== null && game.phase === "playing" && !view.isDealing && (
            <div className={`hud-pill timer-hud urgency-${timerUrgency}`}>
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
            className="hud-pill hud-btn speed-toggle-btn"
            onClick={toggleSpeed}
            aria-label={`Animation speed: ${motionSpeed === "relaxed" ? "Relaxed (1x)" : "Fast (1.4x)"}. Click to switch.`}
            title={motionSpeed === "relaxed" ? "Animation speed: Relaxed" : "Animation speed: Fast"}
          >
            {motionSpeed === "relaxed" ? "1x" : "1.4x"}
          </button>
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
                !view.isDealing && game.phase === "playing" && view.currentPlayerId === seat.id;
              const seatCatchable =
                !view.isDealing &&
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
                    displayCount={view.seatCounts[seat.id] ?? 0}
                    isActive={seatActive}
                    timerProgress={seatActive ? timerProgress : 1}
                    timerUrgency={seatActive ? timerUrgency : "normal"}
                    canCatch={seatCatchable}
                    onCatch={() => {
                      preemptIfBusy();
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
                    !view.isDealing && game.phase === "playing" && view.currentPlayerId === seat.id;
                  const seatCatchable =
                    !view.isDealing &&
                    game.phase === "playing" &&
                    !room.you.isSpectator &&
                    game.unoVulnerablePlayerId === seat.id &&
                    seat.id !== room.you.id;
                  return (
                    <OpponentSeat
                      key={seat.id}
                      seat={seat}
                      displayCount={view.seatCounts[seat.id] ?? 0}
                      isActive={seatActive}
                      timerProgress={seatActive ? timerProgress : 1}
                      timerUrgency={seatActive ? timerUrgency : "normal"}
                      canCatch={seatCatchable}
                      onCatch={() => {
                        preemptIfBusy();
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

        {/* Center piles + dynamic draw-deck thickness + real discard history stack */}
        <div className="center-cluster">
          <div className="piles-stage">
            <button
              ref={drawPileRef}
              type="button"
              className={`center-draw-btn ${canVoluntaryDraw && !view.isDealing ? "can-draw" : ""}`}
              disabled={!canVoluntaryDraw && !canTakePenalty}
              onClick={() => {
                preemptIfBusy();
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
                  : `Draw pile (${view.drawPileCount} left)`
              }
            >
              {Array.from({ length: deckLayerCount }, (_, i) => {
                const depth = deckLayerCount - i;
                return (
                  <div
                    key={depth}
                    className="deck-layer"
                    aria-hidden="true"
                    style={{
                      transform: `translate(${-depth * 2.2}px, ${depth * 2}px) rotate(${-depth * 1.6}deg)`,
                      zIndex: -depth,
                    }}
                  />
                );
              })}
              <CardBack width={deckCardW} />
              <span className="deck-count-tag">{view.drawPileCount}</span>
            </button>

            <div ref={discardWrapRef} className="center-discard-wrap">
              <DirectionArrows
                direction={view.direction}
                width={arrowWidth}
                svgRef={(el) => {
                  arrowsRef.current = el;
                }}
              />

              {/* Real discard history cards underneath the top card (zero fake cards on turn 1!) */}
              {underDiscardCards.map((uCard, i) => {
                const tilt = cardTilt(uCard.id);
                const depth = underDiscardCards.length - i;
                return (
                  <div
                    key={uCard.id}
                    className="discard-history-card"
                    aria-hidden="true"
                    style={{
                      transform: `translate(${(tilt > 0 ? 1 : -1) * depth * 3.5}px, ${depth * 1.5}px) rotate(${tilt}deg)`,
                      zIndex: i,
                    }}
                  >
                    <Card card={uCard} width={pileCardW} />
                  </div>
                );
              })}

              {topDiscard ? (
                <div ref={discardCardRef} className="discard-top-card" style={{ zIndex: 5 }}>
                  <Card card={topDiscard} width={pileCardW} />
                </div>
              ) : (
                <div
                  className="discard-empty-slot"
                  style={{ width: pileCardW, height: Math.round(pileCardW * 1.44) }}
                  aria-hidden="true"
                />
              )}

              {view.pendingDraw > 0 && (
                <div
                  ref={stackBadgeRef}
                  className="stack-pop-badge"
                  style={{ ["--stack-scale" as string]: stackScale }}
                  role="alert"
                >
                  +{view.pendingDraw}
                </div>
              )}
            </div>
          </div>

          {view.currentColor ? (
            <div
              className="color-status-pill"
              data-color={view.currentColor}
              aria-label={`Current color: ${COLOR_NAME[view.currentColor]}`}
            >
              <ColorShape color={view.currentColor} size="14px" />
              <span>{COLOR_NAME[view.currentColor].toUpperCase()}</span>
            </div>
          ) : (
            <div className="color-status-pill is-dealing-pill" aria-hidden="true">
              <span>SHUFFLING</span>
            </div>
          )}

          <div
            key={view.isDealing ? "dealing" : isMyTurnShown ? "mine" : view.currentPlayerId ?? "wait"}
            className={`table-banner ${
              view.isDealing
                ? "dealing"
                : view.pendingDraw > 0 && isMyTurnShown
                  ? "stack"
                  : isMyTurnShown
                    ? "mine"
                    : ""
            }`}
          >
            {view.isDealing
              ? "DEALING CARDS..."
              : game.phase === "finished"
                ? "GAME OVER"
                : isMyTurnShown
                  ? view.pendingDraw > 0
                    ? `STACK A ${stackCardType} OR TAKE ${view.pendingDraw}`
                    : game.bonusCardId && !game.autoEndPending
                      ? "PLAY OR KEEP BONUS!"
                      : game.autoEndPending
                        ? "ENDING TURN..."
                        : "YOUR TURN!"
                  : `${shownCurrentSeat ? formatSeatName(shownCurrentSeat) : "..."}'s turn`}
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
            ) : canTakePenalty && view.pendingDraw > 0 && !view.isDealing ? (
              <>
                <button
                  type="button"
                  className="chunky-btn chunky-red take-penalty-btn"
                  onClick={() => {
                    preemptIfBusy();
                    sfx.penalty();
                    send({ type: "take_penalty" });
                  }}
                >
                  TAKE {view.pendingDraw}
                </button>
                {renderEmojiControl(false)}
              </>
            ) : canPass && isMyTurnShown && !view.isDealing ? (
              <>
                <button
                  type="button"
                  className="chunky-btn chunky-blue action-btn-sm"
                  onClick={() => {
                    preemptIfBusy();
                    send({ type: "pass_turn" });
                  }}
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
                  disabled={!canVoluntaryDraw || view.isDealing}
                  onClick={() => {
                    preemptIfBusy();
                    sfx.drawCard();
                    send({ type: "draw_card" });
                  }}
                >
                  DRAW
                </button>
                {renderEmojiControl(false)}
                {canCallUno && !view.isDealing && (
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
            {canTakePenalty && view.pendingDraw > 0 && !view.isDealing ? (
              <button
                type="button"
                className="chunky-btn chunky-red action-btn-sm"
                onClick={() => {
                  preemptIfBusy();
                  sfx.penalty();
                  send({ type: "take_penalty" });
                }}
              >
                TAKE {view.pendingDraw}
              </button>
            ) : canPass && isMyTurnShown && !view.isDealing ? (
              <button
                type="button"
                className="chunky-btn chunky-blue action-btn-sm"
                onClick={() => {
                  preemptIfBusy();
                  send({ type: "pass_turn" });
                }}
              >
                {game.bonusCardId ? "KEEP BONUS" : "SKIP"}
              </button>
            ) : (
              <button
                type="button"
                className="chunky-btn chunky-blue action-btn-sm"
                disabled={!canVoluntaryDraw || view.isDealing}
                onClick={() => {
                  preemptIfBusy();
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
          <div
            ref={handScrollRef}
            className="hand-scroll-track"
            aria-label={`Your hand (${handCount} cards)`}
          >
            {displayedHand.map((card, idx) => {
              const isIncoming = incomingSet.has(card.id);
              const isPlayableShown = !isIncoming && !view.isDealing && isMyTurnShown && playableSet.has(card.id);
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
                    isIncoming ? "is-incoming" : "",
                    isPlayableShown ? "is-playable" : isMyTurnShown && !isIncoming ? "is-dim" : "",
                    isPending ? "is-pending" : "",
                    isBonus ? "is-bonus" : "",
                  ].join(" ")}
                  style={{ zIndex: isPlayableShown ? 30 + idx : idx + 1 }}
                  aria-disabled={!(isMyTurnLive && playableSet.has(card.id)) || isPending || isIncoming}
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
            {displayedHand.map((card, idx) => {
              const isIncoming = incomingSet.has(card.id);
              const isPlayableShown = !isIncoming && !view.isDealing && isMyTurnShown && playableSet.has(card.id);
              const isPending = pendingCardId === card.id;
              const isBonus = game.bonusCardId === card.id;
              const center = (handCount - 1) / 2;
              const offset = idx - center;
              const maxAngle = isDesktop ? (handCount <= 4 ? 8 : 16) : handCount <= 4 ? 7 : 11;
              const angle = handCount > 1 ? (offset / Math.max(center, 1)) * maxAngle : 0;
              const arcDrop =
                Math.pow(Math.abs(offset), 1.5) *
                (isDesktop ? (isShortLaptop ? 2.1 : 3) : isTinyPhone ? 1.4 : 2.1);
              const lift = isPlayableShown ? (isDesktop ? -20 : isTinyPhone ? -12 : -16) : 0;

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
                    isIncoming ? "is-incoming" : "",
                    isPlayableShown ? "is-playable" : isMyTurnShown && !isIncoming ? "is-dim" : "",
                    isPending ? "is-pending" : "",
                    isBonus ? "is-bonus" : "",
                  ].join(" ")}
                  style={{
                    marginLeft: idx === 0 ? 0 : `${fanOverlap}px`,
                    zIndex: isPlayableShown ? 25 + idx : idx + 1,
                    transform: `translateY(${arcDrop + lift}px) rotate(${angle}deg)`,
                  }}
                  aria-disabled={!(isMyTurnLive && playableSet.has(card.id)) || isPending || isIncoming}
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
            {canCallUno && !view.isDealing && (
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
            <span className="rx-name">{rx.playerName}</span>
          </div>
        ))}
      </div>

      {/* Wild Color Picker */}
      {(pendingWildCard || (isMyTurnLive && game.awaitingColorChoice)) && (
        <ColorPicker
          onPick={handleColorPick}
          onCancel={pendingWildCard ? () => setPendingWildCard(null) : undefined}
        />
      )}

      {/* Results Overlay */}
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
