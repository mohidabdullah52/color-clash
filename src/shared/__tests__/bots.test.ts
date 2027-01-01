import { describe, expect, it } from "vitest";
import { chooseBotAction } from "../bots";
import {
  BotDifficulty,
  callUno,
  catchUno,
  chooseColor,
  countAllCards,
  createGame,
  drawCard,
  finishAutoEnd,
  getCurrentPlayerId,
  passTurn,
  playCard,
  takePenalty,
} from "../engine";

function makeRng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s += 0x6d2b79f5;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe("Bot-only simulation stress test", () => {
  it("completes 2,000 full bot-only games (2 to 7 players) without crashing, stalling, or losing a card", () => {
    const difficulties: BotDifficulty[] = ["easy", "smart"];
    const TOTAL_GAMES = 2000;

    for (let g = 0; g < TOTAL_GAMES; g++) {
      const rng = makeRng(g * 7919 + 13);
      const playerCount = 2 + (g % 6); // 2, 3, 4, 5, 6, 7
      const handSize = ([6, 7, 8] as const)[g % 3];
      const playerIds = Array.from({ length: playerCount }, (_, i) => `bot${i + 1}`);
      let state = createGame(playerIds, handSize, rng);

      let steps = 0;
      const MAX_STEPS = 4000;

      while (state.phase === "playing") {
        steps++;
        if (steps > MAX_STEPS) {
          throw new Error(`Game ${g} stalled after ${MAX_STEPS} steps`);
        }

        // Card conservation invariant: total cards must always be a multiple of 108
        const total = countAllCards(state);
        expect(total % 108).toBe(0);
        expect(total).toBeGreaterThanOrEqual(108);

        if (state.autoEndPending) {
          const res = finishAutoEnd(state);
          expect(res.ok).toBe(true);
          if (!res.ok) throw new Error(res.error);
          state = res.state;
          continue;
        }

        // Occasionally have another bot catch an exposed player
        if (state.unoVulnerablePlayerId && rng() < 0.25) {
          const catcher = playerIds.find((id) => id !== state.unoVulnerablePlayerId)!;
          const catchRes = catchUno(state, catcher, rng);
          if (catchRes.ok) {
            state = catchRes.state;
          }
        }

        const currentId = getCurrentPlayerId(state);
        const diff = difficulties[(g + steps) % 2];
        const action = chooseBotAction(state, currentId, diff, rng);
        expect(action).not.toBeNull();
        if (!action) throw new Error(`Bot ${currentId} returned null action`);

        const res = (() => {
          switch (action.type) {
            case "call_uno":
              return callUno(state, currentId);
            case "play_card":
              return playCard(state, currentId, action.cardId, action.chosenColor);
            case "choose_color":
              return chooseColor(state, currentId, action.color);
            case "draw_card":
              return drawCard(state, currentId, rng);
            case "take_penalty":
              return takePenalty(state, currentId, rng);
            case "pass_turn":
              return passTurn(state, currentId);
          }
        })();

        if (!res.ok) {
          throw new Error(`Game ${g} step ${steps} invalid bot action ${action.type}: ${res.error}`);
        }
        state = res.state;
      }

      // Game finished cleanly with exactly 1 loser and (playerCount - 1) winners
      expect(state.phase).toBe("finished");
      expect(state.finishOrder).toHaveLength(playerCount - 1);
      expect(state.loserId).not.toBeNull();
      expect(state.finishOrder).not.toContain(state.loserId);
      expect(countAllCards(state) % 108).toBe(0);

      // Unique IDs across all cards
      const allIds = [
        ...state.drawPile.map((c) => c.id),
        ...state.discardPile.map((c) => c.id),
        ...state.seatOrder.flatMap((id) => state.players[id].hand.map((c) => c.id)),
      ];
      expect(new Set(allIds).size).toBe(allIds.length);
    }
  }, 30000);
});
