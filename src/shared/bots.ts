import {
  BotDifficulty,
  Card,
  CardColor,
  COLORS,
  GameState,
  getCurrentPlayerId,
  getMostHeldColor,
  getNextActiveIndex,
  isCardPlayableOnState,
} from "./engine";

export type BotAction =
  | { type: "call_uno" }
  | { type: "play_card"; cardId: string; chosenColor?: CardColor }
  | { type: "choose_color"; color: CardColor }
  | { type: "draw_card" }
  | { type: "take_penalty" }
  | { type: "pass_turn" };

/**
 * Compute a bot's next action using only information a human in that seat would see:
 * its own hand, top card, current color, pending draw, opponent card counts.
 */
export function chooseBotAction(
  state: GameState,
  botId: string,
  difficulty: BotDifficulty,
  rng: () => number = Math.random
): BotAction | null {
  if (state.phase !== "playing") return null;
  if (getCurrentPlayerId(state) !== botId) return null;
  if (state.autoEndPending) return null;

  const player = state.players[botId];
  if (!player || player.finished) return null;

  // Pending color choice after playing a Wild/+4
  if (state.awaitingColorChoice) {
    return {
      type: "choose_color",
      color: getMostHeldColor(player.hand, state.currentColor),
    };
  }

  // If holding a bonus card after taking a penalty
  if (state.bonusCardId) {
    const bonus = player.hand.find((c) => c.id === state.bonusCardId);
    if (bonus && isCardPlayableOnState(bonus, state)) {
      if (difficulty === "smart") {
        // Smart bot always plays a legal bonus card if it's helpful (or always plays it to shed a card).
        const chosenColor =
          bonus.color === "wild"
            ? getMostHeldColor(
                player.hand.filter((c) => c.id !== bonus.id),
                state.currentColor
              )
            : undefined;
        return { type: "play_card", cardId: bonus.id, chosenColor };
      }
      // Easy bot plays bonus card 75% of the time
      if (rng() < 0.75) {
        const chosenColor =
          bonus.color === "wild"
            ? COLORS[Math.floor(rng() * COLORS.length)]
            : undefined;
        return { type: "play_card", cardId: bonus.id, chosenColor };
      }
    }
    return { type: "pass_turn" };
  }

  const playable = player.hand.filter((c) => isCardPlayableOnState(c, state));

  // Pre-call UNO before playing the second-to-last card — including when stacking +2/+4!
  if (player.hand.length === 2 && !player.unoCalled && playable.length > 0) {
    const rememberChance = difficulty === "smart" ? 0.92 : 0.45;
    if (rng() < rememberChance) {
      return { type: "call_uno" };
    }
  }

  // Facing a draw stack
  if (state.pendingDraw > 0) {
    if (playable.length > 0) {
      if (difficulty === "smart") {
        // Always stack when possible
        const card = playable[0];
        const chosenColor =
          card.color === "wild"
            ? getMostHeldColor(
                player.hand.filter((c) => c.id !== card.id),
                state.currentColor
              )
            : undefined;
        return { type: "play_card", cardId: card.id, chosenColor };
      }
      // Easy bot stacks randomly
      const card = playable[Math.floor(rng() * playable.length)];
      const chosenColor =
        card.color === "wild"
          ? COLORS[Math.floor(rng() * COLORS.length)]
          : undefined;
      return { type: "play_card", cardId: card.id, chosenColor };
    }
    return { type: "take_penalty" };
  }

  // No playable cards -> draw or pass
  if (playable.length === 0) {
    return state.hasDrawnThisTurn ? { type: "pass_turn" } : { type: "draw_card" };
  }

  // Pick a card
  const chosenCard =
    difficulty === "easy"
      ? playable[Math.floor(rng() * playable.length)]
      : pickSmartCard(state, botId, playable);

  const chosenColor =
    chosenCard.color === "wild"
      ? difficulty === "smart"
        ? getMostHeldColor(
            player.hand.filter((c) => c.id !== chosenCard.id),
            state.currentColor
          )
        : COLORS[Math.floor(rng() * COLORS.length)]
      : undefined;

  return { type: "play_card", cardId: chosenCard.id, chosenColor };
}

function pickSmartCard(state: GameState, botId: string, playable: Card[]): Card {
  const hand = state.players[botId].hand;
  const colorCounts: Record<CardColor, number> = {
    red: 0,
    yellow: 0,
    green: 0,
    blue: 0,
  };
  for (const c of hand) {
    if (c.color !== "wild") colorCounts[c.color]++;
  }

  const nextIdx = getNextActiveIndex(state, state.currentIndex, state.direction, 1);
  const nextPlayerId = state.seatOrder[nextIdx];
  const nextHandSize = state.players[nextPlayerId]?.hand.length ?? 7;
  const nextIsThreat = nextHandSize <= 2;

  let bestCard = playable[0];
  let bestScore = -Infinity;

  for (const card of playable) {
    let score = 0;

    // Prefer shedding colors we hold most of
    if (card.color !== "wild") {
      score += colorCounts[card.color] * 3;
      // Slightly prefer higher numbers to shed early
      if (card.kind === "number") {
        score += (card.number ?? 0) * 0.2;
      }
    }

    // Target threats with action cards
    if (nextIsThreat) {
      if (card.kind === "draw2") score += 18;
      if (card.kind === "skip") score += 15;
      if (card.kind === "reverse") score += 12;
      if (card.kind === "wild4") score += 20;
    } else {
      // Normally save wilds and +4 for when needed
      if (card.kind === "wild") score -= 12;
      if (card.kind === "wild4") score -= 16;
      // Slight preference to save +2/+skip/+reverse over matching numbers
      if (card.kind === "draw2") score += 1;
      if (card.kind === "skip") score += 0.5;
      if (card.kind === "reverse") score += 0.3;
    }

    // If down to 2 cards, aggressively play action cards (including Wild+4) to disrupt & set up win
    if (hand.length <= 2) {
      if (card.kind === "wild4") score += 26;
      else if (card.kind === "draw2") score += 20;
      else if (card.kind === "skip" || card.kind === "reverse") score += 16;
      else if (card.kind === "wild") score += 10;
    }

    if (score > bestScore) {
      bestScore = score;
      bestCard = card;
    }
  }

  return bestCard;
}
