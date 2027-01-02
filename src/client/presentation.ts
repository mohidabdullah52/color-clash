// Pure presentation-state store separating displayed table state from authoritative server state.
// Eliminates deal spoilers, premature hand pop-ins, fake discard under-layers, and abrupt count jumps.

import type { Card, CardColor } from "../shared/engine";
import type { RoomStateView } from "../shared/protocol";

export const MAX_DISCARD_HISTORY = 4;

export interface PresentedState {
  /** Cards currently occupying my hand (sorted); IDs in incomingCardIds render as invisible placeholders. */
  myHand: Card[];
  /** Card IDs currently mid-flight into my hand (slot opens smoothly before card lands). */
  incomingCardIds: string[];
  /** Displayed card count per seat ID (drives both red badge AND opponent mini-fan). */
  seatCounts: Record<string, number>;
  /** Displayed draw pile count (ticks down on deal/draw/penalty, ticks up on reshuffle). */
  drawPileCount: number;
  /** Real discard pile history (last item is top card; empty during deal before opening flip). */
  discardStack: Card[];
  /** Displayed active color (null while dealing before opening card flips). */
  currentColor: CardColor | null;
  /** Displayed pending draw total. */
  pendingDraw: number;
  pendingDrawType: "draw2" | "wild4" | null;
  /** Displayed active turn seat ID (null while dealing). */
  currentPlayerId: string | null;
  /** True during opening deal before opening card flips onto the table. */
  isDealing: boolean;
  /** Displayed play direction (synced with Reverse arrow spin). */
  direction: 1 | -1;
}

function sameCardList(a: Card[], b: Card[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i].id !== b[i].id || a[i].chosenColor !== b[i].chosenColor) return false;
  }
  return true;
}

function clonePresented(p: PresentedState): PresentedState {
  return {
    myHand: p.myHand.slice(),
    incomingCardIds: p.incomingCardIds.slice(),
    seatCounts: { ...p.seatCounts },
    drawPileCount: p.drawPileCount,
    discardStack: p.discardStack.slice(),
    currentColor: p.currentColor,
    pendingDraw: p.pendingDraw,
    pendingDrawType: p.pendingDrawType,
    currentPlayerId: p.currentPlayerId,
    isDealing: p.isDealing,
    direction: p.direction,
  };
}

/** Build a clean 1:1 presentation snapshot from the server state, preserving discard history when continuous. */
export function buildSnapState(
  room: RoomStateView,
  prev?: PresentedState | null
): PresentedState {
  const game = room.game;
  const seatCounts: Record<string, number> = {};
  for (const s of room.seats) {
    seatCounts[s.id] = s.finished ? 0 : s.cardCount;
  }

  if (!game) {
    return {
      myHand: [],
      incomingCardIds: [],
      seatCounts,
      drawPileCount: 0,
      discardStack: [],
      currentColor: null,
      pendingDraw: 0,
      pendingDrawType: null,
      currentPlayerId: null,
      isDealing: false,
      direction: 1,
    };
  }

  let discardStack: Card[];
  if (prev && prev.discardStack.length > 0 && !prev.isDealing) {
    const last = prev.discardStack[prev.discardStack.length - 1];
    if (last.id === game.topCard.id) {
      discardStack = [
        ...prev.discardStack.slice(0, -1),
        game.topCard,
      ].slice(-MAX_DISCARD_HISTORY);
    } else if (prev.discardStack.some((c) => c.id === game.topCard.id)) {
      discardStack = [game.topCard];
    } else {
      discardStack = [...prev.discardStack, game.topCard].slice(-MAX_DISCARD_HISTORY);
    }
  } else {
    discardStack = [game.topCard];
  }

  return {
    myHand: game.myHand.slice(),
    incomingCardIds: [],
    seatCounts,
    drawPileCount: game.drawPileCount,
    discardStack,
    currentColor: game.currentColor,
    pendingDraw: game.pendingDraw,
    pendingDrawType: game.pendingDrawType,
    currentPlayerId: game.currentPlayerId,
    isDealing: false,
    direction: game.direction,
  };
}

/** Prepare presentation state for the start of an opening deal: empty discard, 0s on seats, full draw pile. */
export function beginDealState(room: RoomStateView): PresentedState {
  const game = room.game;
  if (!game) return buildSnapState(room);

  const seatCounts: Record<string, number> = {};
  let totalDealt = 0;
  for (const id of game.seatOrder) {
    seatCounts[id] = 0;
    const seat = room.seats.find((s) => s.id === id);
    totalDealt += seat ? seat.cardCount : game.handSize;
  }

  // Reconstruct the pre-deal deck total cleanly (drawPile + dealt + opening card)
  const preDealDeck = Math.max(game.drawPileCount, game.drawPileCount + totalDealt + 1);

  return {
    myHand: [],
    incomingCardIds: [],
    seatCounts,
    drawPileCount: preDealDeck,
    discardStack: [],
    currentColor: null,
    pendingDraw: 0,
    pendingDrawType: null,
    currentPlayerId: null,
    isDealing: true,
    direction: game.direction,
  };
}

/** Insert a card into myHand at its exact sorted position relative to serverHand, marked incoming (invisible placeholder). */
export function reserveMyCard(
  state: PresentedState,
  card: Card,
  sortedServerHand: Card[]
): PresentedState {
  const next = clonePresented(state);
  if (!next.myHand.some((c) => c.id === card.id)) {
    const order = new Map<string, number>();
    sortedServerHand.forEach((c, idx) => order.set(c.id, idx));
    const targetRank = order.get(card.id) ?? Number.MAX_SAFE_INTEGER;
    let insertAt = next.myHand.length;
    for (let i = 0; i < next.myHand.length; i++) {
      const rank = order.get(next.myHand[i].id);
      if (rank !== undefined && rank > targetRank) {
        insertAt = i;
        break;
      }
    }
    next.myHand.splice(insertAt, 0, card);
  }
  if (!next.incomingCardIds.includes(card.id)) {
    next.incomingCardIds.push(card.id);
  }
  return next;
}

/** Reveal a previously reserved card in myHand right as its flying card lands. */
export function commitMyCard(
  state: PresentedState,
  cardId: string,
  fallbackCard?: Card,
  sortedServerHand?: Card[]
): PresentedState {
  const next = clonePresented(state);
  next.incomingCardIds = next.incomingCardIds.filter((id) => id !== cardId);
  if (fallbackCard && !next.myHand.some((c) => c.id === cardId)) {
    const withCard = sortedServerHand
      ? reserveMyCard(next, fallbackCard, sortedServerHand)
      : { ...next, myHand: [...next.myHand, fallbackCard] };
    withCard.incomingCardIds = withCard.incomingCardIds.filter((id) => id !== cardId);
    return withCard;
  }
  return next;
}

/** Remove a card from my displayed hand (used when I play a card and it lifts out of its slot). */
export function removeMyCard(state: PresentedState, cardId: string): PresentedState {
  const next = clonePresented(state);
  next.myHand = next.myHand.filter((c) => c.id !== cardId);
  next.incomingCardIds = next.incomingCardIds.filter((id) => id !== cardId);
  return next;
}

/** Adjust a seat's displayed card count safely (>= 0). */
export function stepSeatCount(
  state: PresentedState,
  seatId: string,
  delta: number
): PresentedState {
  const next = clonePresented(state);
  const current = next.seatCounts[seatId] ?? 0;
  next.seatCounts[seatId] = Math.max(0, current + delta);
  return next;
}

/** Adjust displayed draw-pile count safely (>= 0). */
export function stepDrawPile(state: PresentedState, delta: number): PresentedState {
  const next = clonePresented(state);
  next.drawPileCount = Math.max(0, next.drawPileCount + delta);
  return next;
}

/** Commit a played card onto the real discard history stack and update color/stack badge. */
export function commitPlayedCard(
  state: PresentedState,
  card: Card,
  opts?: {
    color?: CardColor;
    pendingDraw?: number;
    pendingDrawType?: "draw2" | "wild4" | null;
  }
): PresentedState {
  const next = clonePresented(state);
  const last = next.discardStack[next.discardStack.length - 1];
  if (last && last.id === card.id) {
    next.discardStack[next.discardStack.length - 1] = card;
  } else {
    next.discardStack = [...next.discardStack, card].slice(-MAX_DISCARD_HISTORY);
  }
  if (opts?.color) {
    next.currentColor = opts.color;
  } else if (card.color !== "wild") {
    next.currentColor = card.color;
  } else if (card.chosenColor) {
    next.currentColor = card.chosenColor;
  }
  if (opts?.pendingDraw !== undefined) {
    next.pendingDraw = opts.pendingDraw;
  }
  if (opts?.pendingDrawType !== undefined) {
    next.pendingDrawType = opts.pendingDrawType;
  }
  return next;
}

/** Commit color change (Wild / choose_color). */
export function commitColor(state: PresentedState, color: CardColor): PresentedState {
  const next = clonePresented(state);
  next.currentColor = color;
  if (next.discardStack.length > 0) {
    const top = next.discardStack[next.discardStack.length - 1];
    if (top.color === "wild") {
      next.discardStack[next.discardStack.length - 1] = { ...top, chosenColor: color };
    }
  }
  return next;
}

/** Commit opening card landing onto the empty table and exit dealing state. */
export function commitOpeningCard(
  state: PresentedState,
  card: Card,
  color: CardColor,
  currentPlayerId: string,
  drawPileCount: number
): PresentedState {
  const next = clonePresented(state);
  next.discardStack = [card];
  next.currentColor = color;
  next.currentPlayerId = currentPlayerId;
  next.drawPileCount = drawPileCount;
  next.isDealing = false;
  return next;
}

/** Commit direction reversal in sync with arrow spin. */
export function commitDirection(state: PresentedState, direction: 1 | -1): PresentedState {
  const next = clonePresented(state);
  next.direction = direction;
  return next;
}

/** Commit active turn handoff cleanly after an event finishes. */
export function commitTurn(
  state: PresentedState,
  currentPlayerId: string,
  pendingDraw?: number,
  pendingDrawType?: "draw2" | "wild4" | null
): PresentedState {
  const next = clonePresented(state);
  next.currentPlayerId = currentPlayerId;
  if (pendingDraw !== undefined) next.pendingDraw = pendingDraw;
  if (pendingDrawType !== undefined) next.pendingDrawType = pendingDrawType;
  return next;
}

/** Collapse discard under-cards during a reshuffle leaving only the current top card. */
export function commitReshuffle(state: PresentedState, newDrawPileCount: number): PresentedState {
  const next = clonePresented(state);
  next.discardStack = next.discardStack.length > 0 ? [next.discardStack[next.discardStack.length - 1]] : [];
  next.drawPileCount = Math.max(0, newDrawPileCount);
  return next;
}

/** Equality helper used in tests and idle-state invariant verification. */
export function presentedMatchesServer(
  presented: PresentedState,
  room: RoomStateView
): boolean {
  const game = room.game;
  if (!game) return !presented.isDealing && presented.myHand.length === 0;
  if (presented.isDealing) return false;
  if (presented.incomingCardIds.length > 0) return false;
  if (!sameCardList(presented.myHand, game.myHand)) return false;
  if (presented.drawPileCount !== game.drawPileCount) return false;
  if (presented.currentColor !== game.currentColor) return false;
  if (presented.pendingDraw !== game.pendingDraw) return false;
  if (presented.pendingDrawType !== game.pendingDrawType) return false;
  if (presented.currentPlayerId !== game.currentPlayerId) return false;
  if (presented.direction !== game.direction) return false;
  const top = presented.discardStack[presented.discardStack.length - 1];
  if (!top || top.id !== game.topCard.id) return false;
  for (const s of room.seats) {
    const expected = s.finished ? 0 : s.cardCount;
    if ((presented.seatCounts[s.id] ?? 0) !== expected) return false;
  }
  return true;
}

/** Minimal observable store for React subscription via useSyncExternalStore or listener. */
export class PresentationStore {
  private state: PresentedState | null = null;
  private listeners = new Set<() => void>();

  getSnapshot = (): PresentedState | null => this.state;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  set(next: PresentedState) {
    this.state = next;
    for (const l of this.listeners) l();
  }

  update(fn: (prev: PresentedState) => PresentedState) {
    if (!this.state) return;
    this.state = fn(this.state);
    for (const l of this.listeners) l();
  }

  snap(room: RoomStateView) {
    this.set(buildSnapState(room, this.state));
  }

  beginDeal(room: RoomStateView) {
    this.set(beginDealState(room));
  }
}
