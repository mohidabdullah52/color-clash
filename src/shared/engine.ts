export type CardColor = "red" | "yellow" | "green" | "blue";
export type CardKind =
  | "number"
  | "skip"
  | "reverse"
  | "draw2"
  | "wild"
  | "wild4";

export interface Card {
  id: string;
  color: CardColor | "wild";
  kind: CardKind;
  number?: number; // 0-9 when kind === "number"
  chosenColor?: CardColor; // set while a wild/wild4 is on top of discard
}

export type HandSize = 6 | 7 | 8;
export type BotDifficulty = "easy" | "smart";
export type GamePhase = "playing" | "finished";

export interface PlayerState {
  id: string;
  hand: Card[];
  finished: boolean;
  /** True if player pressed UNO while holding 2 cards on their turn (or just after going to 1). */
  unoCalled: boolean;
}

export interface GameEvent {
  type:
    | "game_started"
    | "card_played"
    | "card_drawn"
    | "turn_passed"
    | "penalty_taken"
    | "bonus_kept"
    | "color_chosen"
    | "player_skipped"
    | "direction_reversed"
    | "uno_called"
    | "uno_caught"
    | "deck_reshuffled"
    | "fresh_deck_added"
    | "player_finished"
    | "game_finished";
  playerId?: string;
  targetId?: string;
  card?: Card;
  color?: CardColor;
  count?: number;
  place?: number;
  skipped?: boolean;
}

export interface GameState {
  phase: GamePhase;
  handSize: HandSize;
  /** Seating order for this game (randomized at start). */
  seatOrder: string[];
  players: Record<string, PlayerState>;
  currentIndex: number; // index into seatOrder
  direction: 1 | -1; // 1 = clockwise, -1 = counter-clockwise
  drawPile: Card[];
  discardPile: Card[]; // last item is the top card
  currentColor: CardColor;
  /** Accumulated draw penalty waiting for the current player. */
  pendingDraw: number;
  pendingDrawType: "draw2" | "wild4" | null;
  /** True if current player already drew voluntarily this turn. */
  hasDrawnThisTurn: boolean;
  /** Set after taking a penalty if the bonus card is playable and awaiting play/keep. */
  bonusCardId: string | null;
  /** True if the current player played a wild/wild4 and hasn't picked a color yet (timeout safety / two-step option). */
  awaitingColorChoice: boolean;
  /** Player who went down to 1 card without calling UNO; catchable until the next player acts. */
  unoVulnerablePlayerId: string | null;
  /** Players who emptied their hand, in finishing order (1st, 2nd, ...). */
  finishOrder: string[];
  /** The single remaining player with cards when phase === "finished". */
  loserId: string | null;
  /** Monotonically increasing counter for unique card IDs across fresh decks. */
  nextCardSeq: number;
  /** Turn counter incremented whenever a turn advances. */
  turnNumber: number;
  /** Auto-end delay hint: when true, no legal move remains after drawing or taking penalty bonus. */
  autoEndPending: boolean;
  /** Last events produced by the most recent action (cleared on next action). */
  lastEvents: GameEvent[];
}

export type EngineResult =
  | { ok: true; state: GameState; events: GameEvent[] }
  | { ok: false; error: string };

export const COLORS: readonly CardColor[] = ["red", "yellow", "green", "blue"];

export const COLOR_LABELS: Record<CardColor, string> = {
  red: "Red",
  yellow: "Yellow",
  green: "Green",
  blue: "Blue",
};

/** Build a standard 108-card deck with unique IDs starting at startSeq. */
export function createStandardDeck(startSeq: number): {
  cards: Card[];
  nextSeq: number;
} {
  let seq = startSeq;
  const cards: Card[] = [];

  for (const color of COLORS) {
    // One 0 per color
    cards.push({ id: `c${seq++}`, color, kind: "number", number: 0 });
    // Two each of 1-9
    for (let n = 1; n <= 9; n++) {
      cards.push({ id: `c${seq++}`, color, kind: "number", number: n });
      cards.push({ id: `c${seq++}`, color, kind: "number", number: n });
    }
    // Two Skip, two Reverse, two +2
    for (let i = 0; i < 2; i++) {
      cards.push({ id: `c${seq++}`, color, kind: "skip" });
      cards.push({ id: `c${seq++}`, color, kind: "reverse" });
      cards.push({ id: `c${seq++}`, color, kind: "draw2" });
    }
  }

  // 4 Wild and 4 Wild Draw Four
  for (let i = 0; i < 4; i++) {
    cards.push({ id: `c${seq++}`, color: "wild", kind: "wild" });
    cards.push({ id: `c${seq++}`, color: "wild", kind: "wild4" });
  }

  return { cards, nextSeq: seq };
}

/** Fisher-Yates shuffle returning a new array. */
export function shuffle<T>(items: readonly T[], rng: () => number = Math.random): T[] {
  const arr = items.slice();
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

/** Sort a hand cleanly by color then type/number for readable display. */
export function sortHand(hand: readonly Card[]): Card[] {
  const colorRank: Record<Card["color"], number> = {
    red: 0,
    yellow: 1,
    green: 2,
    blue: 3,
    wild: 4,
  };
  const kindRank: Record<CardKind, number> = {
    number: 0,
    skip: 1,
    reverse: 2,
    draw2: 3,
    wild: 4,
    wild4: 5,
  };
  return hand.slice().sort((a, b) => {
    const cDiff = colorRank[a.color] - colorRank[b.color];
    if (cDiff !== 0) return cDiff;
    const kDiff = kindRank[a.kind] - kindRank[b.kind];
    if (kDiff !== 0) return kDiff;
    return (a.number ?? 0) - (b.number ?? 0);
  });
}

export function getTopCard(state: GameState): Card {
  return state.discardPile[state.discardPile.length - 1];
}

export function getCurrentPlayerId(state: GameState): string {
  return state.seatOrder[state.currentIndex];
}

export function getActivePlayerIds(state: GameState): string[] {
  return state.seatOrder.filter((id) => !state.players[id].finished);
}

export function getActiveCount(state: GameState): number {
  let count = 0;
  for (const id of state.seatOrder) {
    if (!state.players[id].finished) count++;
  }
  return count;
}

/** Find the next active seat index from `fromIndex` going `steps` in `direction`. */
export function getNextActiveIndex(
  state: GameState,
  fromIndex: number,
  direction: 1 | -1,
  steps = 1
): number {
  const len = state.seatOrder.length;
  let idx = fromIndex;
  for (let s = 0; s < steps; s++) {
    let guard = 0;
    do {
      idx = (idx + direction + len) % len;
      guard++;
      if (guard > len + 1) return fromIndex;
    } while (state.players[state.seatOrder[idx]].finished);
  }
  return idx;
}

/** Check if a card is legal to play on the current state (ignoring turn ownership and bonus lock). */
export function isCardPlayableOnState(card: Card, state: Pick<GameState, "discardPile" | "currentColor" | "pendingDraw" | "pendingDrawType">): boolean {
  const top = state.discardPile[state.discardPile.length - 1];
  if (!top) return true;

  // When facing a draw stack, ONLY matching draw cards are legal (no mixing +2 and +4).
  if (state.pendingDraw > 0 && state.pendingDrawType) {
    return card.kind === state.pendingDrawType;
  }

  // Wild and Wild +4 are playable anytime (no challenge rule) when no stack is active.
  if (card.kind === "wild" || card.kind === "wild4") {
    return true;
  }

  // Match current color
  if (card.color === state.currentColor) {
    return true;
  }

  // Match number or symbol of top card
  if (card.kind === "number" && top.kind === "number") {
    return card.number === top.number;
  }
  if (card.kind !== "number" && card.kind === top.kind) {
    return true;
  }

  return false;
}

/** Returns IDs of all cards in `playerId`'s hand that are legally playable right now. */
export function getPlayableCardIds(state: GameState, playerId: string): string[] {
  if (state.phase !== "playing") return [];
  if (getCurrentPlayerId(state) !== playerId) return [];
  if (state.awaitingColorChoice || state.autoEndPending) return [];

  const player = state.players[playerId];
  if (!player || player.finished) return [];

  // After taking a penalty, ONLY the bonus card may be played (if legal).
  if (state.bonusCardId) {
    const bonusCard = player.hand.find((c) => c.id === state.bonusCardId);
    if (bonusCard && isCardPlayableOnState(bonusCard, state)) {
      return [bonusCard.id];
    }
    return [];
  }

  return player.hand
    .filter((c) => isCardPlayableOnState(c, state))
    .map((c) => c.id);
}

/** Count how many cards of each normal color a player holds. */
export function getMostHeldColor(hand: readonly Card[], fallback: CardColor = "red"): CardColor {
  const counts: Record<CardColor, number> = {
    red: 0,
    yellow: 0,
    green: 0,
    blue: 0,
  };
  for (const c of hand) {
    if (c.color !== "wild") counts[c.color]++;
  }
  let best = fallback;
  let max = -1;
  for (const color of COLORS) {
    if (counts[color] > max) {
      max = counts[color];
      best = color;
    }
  }
  return max > 0 ? best : fallback;
}

/** Draw a single card from state.drawPile, reshuffling discardPile or adding a fresh 108-card deck if needed. */
function drawOneCardMutable(
  state: GameState,
  events: GameEvent[],
  rng: () => number
): Card {
  if (state.drawPile.length === 0) {
    if (state.discardPile.length > 1) {
      const top = state.discardPile[state.discardPile.length - 1];
      const toShuffle = state.discardPile.slice(0, -1).map((c) => {
        if (c.color === "wild") {
          const { chosenColor: _, ...rest } = c;
          return rest;
        }
        return { ...c };
      });
      state.discardPile = [top];
      state.drawPile = shuffle(toShuffle, rng);
      events.push({ type: "deck_reshuffled", count: state.drawPile.length });
    }
  }

  if (state.drawPile.length === 0) {
    const fresh = createStandardDeck(state.nextCardSeq);
    state.nextCardSeq = fresh.nextSeq;
    state.drawPile = shuffle(fresh.cards, rng);
    events.push({ type: "fresh_deck_added", count: state.drawPile.length });
  }

  return state.drawPile.pop()!;
}

/** Deep-ish clone of GameState so engine functions remain pure. */
function cloneState(state: GameState): GameState {
  const players: Record<string, PlayerState> = {};
  for (const id of state.seatOrder) {
    const p = state.players[id];
    players[id] = {
      ...p,
      hand: p.hand.slice(),
    };
  }
  return {
    ...state,
    seatOrder: state.seatOrder.slice(),
    players,
    drawPile: state.drawPile.slice(),
    discardPile: state.discardPile.slice(),
    finishOrder: state.finishOrder.slice(),
    lastEvents: [],
  };
}

/** Initialize a brand new game with 2 to 7 player IDs. */
export function createGame(
  playerIds: readonly string[],
  handSize: HandSize = 7,
  rng: () => number = Math.random
): GameState {
  if (playerIds.length < 2 || playerIds.length > 7) {
    throw new Error("Game requires 2 to 7 players.");
  }

  const seatOrder = shuffle(playerIds, rng);
  const { cards, nextSeq } = createStandardDeck(1);
  let drawPile = shuffle(cards, rng);

  const players: Record<string, PlayerState> = {};
  for (const id of seatOrder) {
    players[id] = {
      id,
      hand: [],
      finished: false,
      unoCalled: false,
    };
  }

  // Deal cards round-robin
  for (let r = 0; r < handSize; r++) {
    for (const id of seatOrder) {
      players[id].hand.push(drawPile.pop()!);
    }
  }

  // Flip opening card: MUST be a number card (0-9). Put back and reshuffle if not.
  let openingCard: Card | undefined;
  let attempts = 0;
  while (!openingCard) {
    attempts++;
    if (attempts > 500) {
      throw new Error("Could not find a number opening card.");
    }
    const candidate = drawPile.pop()!;
    if (candidate.kind === "number" && candidate.color !== "wild") {
      openingCard = candidate;
    } else {
      drawPile.push(candidate);
      drawPile = shuffle(drawPile, rng);
    }
  }

  const startingIndex = Math.floor(rng() * seatOrder.length);
  const events: GameEvent[] = [{ type: "game_started", playerId: seatOrder[startingIndex] }];

  return {
    phase: "playing",
    handSize,
    seatOrder,
    players,
    currentIndex: startingIndex,
    direction: 1,
    drawPile,
    discardPile: [openingCard],
    currentColor: openingCard.color as CardColor,
    pendingDraw: 0,
    pendingDrawType: null,
    hasDrawnThisTurn: false,
    bonusCardId: null,
    awaitingColorChoice: false,
    unoVulnerablePlayerId: null,
    finishOrder: [],
    loserId: null,
    nextCardSeq: nextSeq,
    turnNumber: 1,
    autoEndPending: false,
    lastEvents: events,
  };
}

/** Clear any pending UNO catch window when another player acts. */
function clearUnoVulnerabilityIfOtherActs(state: GameState, actorId: string) {
  if (state.unoVulnerablePlayerId && state.unoVulnerablePlayerId !== actorId) {
    state.unoVulnerablePlayerId = null;
  }
}

/** Helper to mark a player as finished and check if only one active player remains (loser). */
function checkFinishMutable(state: GameState, playerId: string, events: GameEvent[]): boolean {
  const player = state.players[playerId];
  if (player.hand.length === 0 && !player.finished) {
    player.finished = true;
    player.unoCalled = false;
    if (state.unoVulnerablePlayerId === playerId) {
      state.unoVulnerablePlayerId = null;
    }
    state.finishOrder.push(playerId);
    events.push({
      type: "player_finished",
      playerId,
      place: state.finishOrder.length,
    });

    const activeIds = getActivePlayerIds(state);
    if (activeIds.length <= 1) {
      state.phase = "finished";
      state.loserId = activeIds[0] ?? null;
      state.awaitingColorChoice = false;
      state.autoEndPending = false;
      state.bonusCardId = null;
      state.hasDrawnThisTurn = false;
      events.push({ type: "game_finished", playerId: state.loserId ?? undefined });
      return true;
    }
  }
  return false;
}

/** Apply the turn advance after a card is played (and color already chosen for wilds). */
function advanceAfterCardMutable(
  state: GameState,
  playedCard: Card,
  actorId: string,
  events: GameEvent[]
) {
  const activeBefore = getActivePlayerIds(state);
  const actorFinished = state.players[actorId].finished;
  // Number of active players remaining right now (after actor may have finished)
  const activeNow = activeBefore.length;

  // Reset per-turn flags
  state.hasDrawnThisTurn = false;
  state.bonusCardId = null;
  state.autoEndPending = false;
  state.turnNumber++;

  if (state.phase === "finished") return;

  if (playedCard.kind === "draw2") {
    state.pendingDraw += 2;
    state.pendingDrawType = "draw2";
    state.currentIndex = getNextActiveIndex(state, state.currentIndex, state.direction, 1);
    return;
  }

  if (playedCard.kind === "wild4") {
    state.pendingDraw += 4;
    state.pendingDrawType = "wild4";
    state.currentIndex = getNextActiveIndex(state, state.currentIndex, state.direction, 1);
    return;
  }

  if (playedCard.kind === "skip") {
    const skippedIdx = getNextActiveIndex(state, state.currentIndex, state.direction, 1);
    const skippedId = state.seatOrder[skippedIdx];
    events.push({ type: "player_skipped", targetId: skippedId });
    state.currentIndex = getNextActiveIndex(state, skippedIdx, state.direction, 1);
    return;
  }

  if (playedCard.kind === "reverse") {
    state.direction = state.direction === 1 ? -1 : 1;
    events.push({ type: "direction_reversed" });
    if (activeNow === 2) {
      if (!actorFinished) {
        // With 2 active players and actor still active, Reverse acts like Skip -> actor goes again!
        const skippedIdx = getNextActiveIndex(state, state.currentIndex, state.direction, 1);
        events.push({ type: "player_skipped", targetId: state.seatOrder[skippedIdx] });
        // currentIndex stays on actor
      } else {
        // Actor finished and 2 remain: skip the immediate next active player in the new direction!
        const skippedIdx = getNextActiveIndex(state, state.currentIndex, state.direction, 1);
        events.push({ type: "player_skipped", targetId: state.seatOrder[skippedIdx] });
        state.currentIndex = getNextActiveIndex(state, skippedIdx, state.direction, 1);
      }
    } else {
      state.currentIndex = getNextActiveIndex(state, state.currentIndex, state.direction, 1);
    }
    return;
  }

  // Normal number or wild card
  state.currentIndex = getNextActiveIndex(state, state.currentIndex, state.direction, 1);
}

/** Play a card from the current player's hand. Wild/+4 can pass chosenColor immediately, or omit it to enter awaitingColorChoice. */
export function playCard(
  state: GameState,
  playerId: string,
  cardId: string,
  chosenColor?: CardColor
): EngineResult {
  if (state.phase !== "playing") return { ok: false, error: "Game is already over." };
  if (getCurrentPlayerId(state) !== playerId) return { ok: false, error: "It is not your turn." };
  if (state.awaitingColorChoice) return { ok: false, error: "Choose a color first." };
  if (state.autoEndPending) return { ok: false, error: "Your turn is ending." };

  const player = state.players[playerId];
  const cardIdx = player.hand.findIndex((c) => c.id === cardId);
  if (cardIdx === -1) return { ok: false, error: "Card not in hand." };

  const card = player.hand[cardIdx];

  // If holding a bonus card after taking a penalty, only the bonus card may be played.
  if (state.bonusCardId && card.id !== state.bonusCardId) {
    return { ok: false, error: "You may only play the bonus card or keep it." };
  }

  if (!isCardPlayableOnState(card, state)) {
    return { ok: false, error: "That card cannot be played right now." };
  }

  const next = cloneState(state);
  const events: GameEvent[] = [];

  // Another player acting closes any previous UNO catch window.
  clearUnoVulnerabilityIfOtherActs(next, playerId);

  const nextPlayer = next.players[playerId];
  const [removed] = nextPlayer.hand.splice(cardIdx, 1);
  const played: Card =
    removed.color === "wild" && chosenColor
      ? { ...removed, chosenColor }
      : { ...removed };

  next.discardPile.push(played);
  if (played.color !== "wild") {
    next.currentColor = played.color;
  } else if (chosenColor) {
    next.currentColor = chosenColor;
  }

  events.push({ type: "card_played", playerId, card: played, color: chosenColor });

  // Reset bonus flag once played
  next.bonusCardId = null;

  // Handle going down to 1 card (UNO window)
  if (nextPlayer.hand.length === 1) {
    if (!nextPlayer.unoCalled) {
      next.unoVulnerablePlayerId = playerId;
    } else {
      // Pre-called UNO fulfilled; keep vulnerable clear
      if (next.unoVulnerablePlayerId === playerId) {
        next.unoVulnerablePlayerId = null;
      }
    }
  } else if (nextPlayer.hand.length > 1) {
    nextPlayer.unoCalled = false;
  }

  // If wild/+4 without a chosenColor, pause for color choice (unless game already ended because only 1 player remains).
  if (played.color === "wild" && !chosenColor) {
    // Wait to check game finish until color is chosen? If only 2 active players remain and actor just emptied hand, end immediately.
    if (nextPlayer.hand.length === 0 && getActiveCount(next) === 2) {
      // Pick fallback color and finish game cleanly
      const fallback = getMostHeldColor(nextPlayer.hand, next.currentColor);
      played.chosenColor = fallback;
      next.currentColor = fallback;
      checkFinishMutable(next, playerId, events);
      next.lastEvents = events;
      return { ok: true, state: next, events };
    }
    next.awaitingColorChoice = true;
    next.hasDrawnThisTurn = false;
    next.autoEndPending = false;
    next.lastEvents = events;
    return { ok: true, state: next, events };
  }

  const gameEnded = checkFinishMutable(next, playerId, events);
  if (!gameEnded) {
    advanceAfterCardMutable(next, played, playerId, events);
  }

  next.lastEvents = events;
  return { ok: true, state: next, events };
}

/** Complete a pending color choice after playing a Wild or Wild +4. */
export function chooseColor(
  state: GameState,
  playerId: string,
  color: CardColor
): EngineResult {
  if (state.phase !== "playing") return { ok: false, error: "Game is already over." };
  if (getCurrentPlayerId(state) !== playerId) return { ok: false, error: "It is not your turn." };
  if (!state.awaitingColorChoice) return { ok: false, error: "No color choice is pending." };
  if (!COLORS.includes(color)) return { ok: false, error: "Invalid color." };

  const next = cloneState(state);
  const events: GameEvent[] = [];

  const top = next.discardPile[next.discardPile.length - 1];
  top.chosenColor = color;
  next.currentColor = color;
  next.awaitingColorChoice = false;
  events.push({ type: "color_chosen", playerId, color });

  const gameEnded = checkFinishMutable(next, playerId, events);
  if (!gameEnded) {
    advanceAfterCardMutable(next, top, playerId, events);
  }

  next.lastEvents = events;
  return { ok: true, state: next, events };
}

/** Voluntarily draw one card on your turn (only when not facing a draw stack). */
export function drawCard(
  state: GameState,
  playerId: string,
  rng: () => number = Math.random
): EngineResult {
  if (state.phase !== "playing") return { ok: false, error: "Game is already over." };
  if (getCurrentPlayerId(state) !== playerId) return { ok: false, error: "It is not your turn." };
  if (state.awaitingColorChoice) return { ok: false, error: "Choose a color first." };
  if (state.autoEndPending) return { ok: false, error: "Your turn is ending." };
  if (state.pendingDraw > 0) return { ok: false, error: "You must stack or take the draw penalty." };
  if (state.bonusCardId) return { ok: false, error: "Play or keep your bonus card." };
  if (state.hasDrawnThisTurn) return { ok: false, error: "You already drew a card this turn." };

  const next = cloneState(state);
  const events: GameEvent[] = [];

  clearUnoVulnerabilityIfOtherActs(next, playerId);

  const player = next.players[playerId];
  const card = drawOneCardMutable(next, events, rng);
  player.hand.push(card);
  player.unoCalled = false;
  if (next.unoVulnerablePlayerId === playerId) {
    next.unoVulnerablePlayerId = null;
  }
  next.hasDrawnThisTurn = true;
  events.push({ type: "card_drawn", playerId, count: 1 });

  // If nothing in the hand is legal after drawing, mark autoEndPending (caller advances turn after short delay).
  const playable = player.hand.some((c) => isCardPlayableOnState(c, next));
  if (!playable) {
    next.autoEndPending = true;
  }

  next.lastEvents = events;
  return { ok: true, state: next, events };
}

/**
 * Take the accumulated draw penalty:
 * - On +2 (or a +2 chain): draw the penalty cards and the player's turn is skipped immediately.
 * - On +4 (or a +4 chain): draw the penalty cards and keep the turn (any legal card may be played, or End Turn).
 */
export function takePenalty(
  state: GameState,
  playerId: string,
  rng: () => number = Math.random
): EngineResult {
  if (state.phase !== "playing") return { ok: false, error: "Game is already over." };
  if (getCurrentPlayerId(state) !== playerId) return { ok: false, error: "It is not your turn." };
  if (state.awaitingColorChoice) return { ok: false, error: "Choose a color first." };
  if (state.autoEndPending) return { ok: false, error: "Your turn is ending." };
  if (state.pendingDraw <= 0) return { ok: false, error: "There is no draw penalty to take." };

  const next = cloneState(state);
  const events: GameEvent[] = [];

  clearUnoVulnerabilityIfOtherActs(next, playerId);

  const player = next.players[playerId];
  const penaltyCount = next.pendingDraw;
  const penaltyType = next.pendingDrawType;

  // 1. Draw the full accumulated penalty, reset stack to zero.
  for (let i = 0; i < penaltyCount; i++) {
    player.hand.push(drawOneCardMutable(next, events, rng));
  }
  next.pendingDraw = 0;
  next.pendingDrawType = null;
  player.unoCalled = false;
  if (next.unoVulnerablePlayerId === playerId) {
    next.unoVulnerablePlayerId = null;
  }

  // 2. +2 (or +2 chain): player picks up the cards and their turn is skipped immediately.
  if (penaltyType === "draw2") {
    events.push({ type: "penalty_taken", playerId, count: penaltyCount, skipped: true });
    events.push({ type: "player_skipped", targetId: playerId });
    next.hasDrawnThisTurn = false;
    next.bonusCardId = null;
    next.autoEndPending = false;
    next.turnNumber++;
    next.currentIndex = getNextActiveIndex(next, next.currentIndex, next.direction, 1);
    next.lastEvents = events;
    return { ok: true, state: next, events };
  }

  // 3. +4 (or +4 chain): player keeps their turn and may play ANY legal card (or End Turn).
  events.push({ type: "penalty_taken", playerId, count: penaltyCount, skipped: false });
  next.bonusCardId = null;
  next.hasDrawnThisTurn = true;
  const hasPlayable = player.hand.some((c) => isCardPlayableOnState(c, next));
  next.autoEndPending = !hasPlayable;

  next.lastEvents = events;
  return { ok: true, state: next, events };
}

/** Pass the turn after drawing voluntarily or keeping a legal bonus card. */
export function passTurn(state: GameState, playerId: string): EngineResult {
  if (state.phase !== "playing") return { ok: false, error: "Game is already over." };
  if (getCurrentPlayerId(state) !== playerId) return { ok: false, error: "It is not your turn." };
  if (state.awaitingColorChoice) return { ok: false, error: "Choose a color first." };
  if (!state.hasDrawnThisTurn && !state.bonusCardId && !state.autoEndPending) {
    return { ok: false, error: "Draw a card before ending your turn." };
  }

  const next = cloneState(state);
  const events: GameEvent[] = [];

  if (next.bonusCardId && !next.autoEndPending) {
    events.push({ type: "bonus_kept", playerId });
  } else {
    events.push({ type: "turn_passed", playerId });
  }

  next.hasDrawnThisTurn = false;
  next.bonusCardId = null;
  next.autoEndPending = false;
  next.turnNumber++;
  next.currentIndex = getNextActiveIndex(next, next.currentIndex, next.direction, 1);

  next.lastEvents = events;
  return { ok: true, state: next, events };
}

/** Advance turn immediately when autoEndPending is true (called by server alarm or test). */
export function finishAutoEnd(state: GameState): EngineResult {
  if (state.phase !== "playing") return { ok: false, error: "Game is already over." };
  if (!state.autoEndPending) return { ok: false, error: "No auto-end pending." };

  const actorId = getCurrentPlayerId(state);
  return passTurn(state, actorId);
}

/** Handle a 30-second turn timeout per section 12. */
export function handleTimeout(
  state: GameState,
  rng: () => number = Math.random
): EngineResult {
  if (state.phase !== "playing") return { ok: false, error: "Game is already over." };

  const playerId = getCurrentPlayerId(state);

  // If a color choice is pending, pick the color they hold most.
  if (state.awaitingColorChoice) {
    const color = getMostHeldColor(state.players[playerId].hand, state.currentColor);
    return chooseColor(state, playerId, color);
  }

  // If auto-end is already pending, end the turn immediately.
  if (state.autoEndPending) {
    return finishAutoEnd(state);
  }

  // If facing a stack, take the penalty and end the turn without playing.
  if (state.pendingDraw > 0) {
    const res = takePenalty(state, playerId, rng);
    if (!res.ok) return res;
    // On +2 / +2 chain, takePenalty already skipped the turn — do NOT advance twice!
    if (res.state.turnNumber !== state.turnNumber) {
      return res;
    }
    const endState = cloneState(res.state);
    endState.hasDrawnThisTurn = false;
    endState.bonusCardId = null;
    endState.autoEndPending = false;
    endState.turnNumber++;
    endState.currentIndex = getNextActiveIndex(endState, endState.currentIndex, endState.direction, 1);
    const events = [...res.events, { type: "turn_passed" as const, playerId }];
    endState.lastEvents = events;
    return { ok: true, state: endState, events };
  }

  // If they haven't drawn, draw one and end the turn.
  if (!state.hasDrawnThisTurn) {
    const res = drawCard(state, playerId, rng);
    if (!res.ok) return res;
    const endState = cloneState(res.state);
    endState.hasDrawnThisTurn = false;
    endState.bonusCardId = null;
    endState.autoEndPending = false;
    endState.turnNumber++;
    endState.currentIndex = getNextActiveIndex(endState, endState.currentIndex, endState.direction, 1);
    const events = [...res.events, { type: "turn_passed" as const, playerId }];
    endState.lastEvents = events;
    return { ok: true, state: endState, events };
  }

  // If they have drawn (or have a bonus card awaiting decision), end the turn.
  return passTurn(state, playerId);
}

/** Player presses "UNO!" just before (2 cards on their turn) or just after going to 1 card. */
export function callUno(state: GameState, playerId: string): EngineResult {
  if (state.phase !== "playing") return { ok: false, error: "Game is already over." };
  const player = state.players[playerId];
  if (!player || player.finished) return { ok: false, error: "Player is not active." };

  const canPreCall =
    getCurrentPlayerId(state) === playerId &&
    player.hand.length === 2 &&
    !state.autoEndPending &&
    !state.awaitingColorChoice &&
    getPlayableCardIds(state, playerId).length > 0;
  const canPostCall = player.hand.length === 1 && state.unoVulnerablePlayerId === playerId;
  const alreadySafe = player.hand.length === 1 && player.unoCalled;

  if (alreadySafe) {
    return { ok: false, error: "You already called UNO!" };
  }
  if (!canPreCall && !canPostCall) {
    return { ok: false, error: "You can only call UNO when down to 1 or 2 cards." };
  }

  const next = cloneState(state);
  next.players[playerId].unoCalled = true;
  if (next.unoVulnerablePlayerId === playerId) {
    next.unoVulnerablePlayerId = null;
  }
  const events: GameEvent[] = [{ type: "uno_called", playerId }];
  next.lastEvents = events;
  return { ok: true, state: next, events };
}

/** Another player presses "Catch!" on a player who went down to 1 card without calling UNO. */
export function catchUno(
  state: GameState,
  catcherId: string,
  rng: () => number = Math.random
): EngineResult {
  if (state.phase !== "playing") return { ok: false, error: "Game is already over." };
  const targetId = state.unoVulnerablePlayerId;
  if (!targetId) return { ok: false, error: "No one to catch right now." };
  if (targetId === catcherId) return { ok: false, error: "You cannot catch yourself." };
  if (!state.players[catcherId]) return { ok: false, error: "Unknown player." };

  const next = cloneState(state);
  const events: GameEvent[] = [];
  const target = next.players[targetId];

  target.hand.push(drawOneCardMutable(next, events, rng));
  target.hand.push(drawOneCardMutable(next, events, rng));
  target.unoCalled = false;
  next.unoVulnerablePlayerId = null;

  events.push({ type: "uno_caught", playerId: catcherId, targetId, count: 2 });
  next.lastEvents = events;
  return { ok: true, state: next, events };
}

/** Sanity helper: total number of cards across hands, draw pile, and discard pile. */
export function countAllCards(state: GameState): number {
  let total = state.drawPile.length + state.discardPile.length;
  for (const id of state.seatOrder) {
    total += state.players[id].hand.length;
  }
  return total;
}
