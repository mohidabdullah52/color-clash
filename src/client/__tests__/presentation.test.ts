import { describe, expect, it } from "vitest";
import type { Card } from "../../shared/engine";
import type { RoomStateView } from "../../shared/protocol";
import {
  beginDealState,
  buildSnapState,
  commitColor,
  commitMyCard,
  commitOpeningCard,
  commitPlayedCard,
  commitReshuffle,
  MAX_DISCARD_HISTORY,
  presentedMatchesServer,
  PresentationStore,
  removeMyCard,
  reserveMyCard,
  stepDrawPile,
  stepSeatCount,
} from "../presentation";

function card(id: string, color: Card["color"], num = 1): Card {
  return { id, color, kind: "number", number: num };
}

function makeRoom(overrides?: Partial<RoomStateView["game"]>): RoomStateView {
  const myHand = [
    card("r2", "red", 2),
    card("y5", "yellow", 5),
    card("b7", "blue", 7),
  ];
  return {
    code: "TEST99",
    status: "playing",
    isSolo: true,
    hostId: "me",
    settings: { handSize: 3 as 7, botDifficulty: "smart" },
    seats: [
      {
        id: "me",
        name: "You",
        isBot: false,
        connected: true,
        botTakeover: false,
        isHost: true,
        cardCount: myHand.length,
        finished: false,
        finishPlace: null,
        isLoser: false,
        unoCalled: false,
        unoVulnerable: false,
      },
      {
        id: "bot1",
        name: "Nova",
        isBot: true,
        connected: true,
        botTakeover: false,
        isHost: false,
        cardCount: 3,
        finished: false,
        finishPlace: null,
        isLoser: false,
        unoCalled: false,
        unoVulnerable: false,
      },
      {
        id: "bot2",
        name: "Spark",
        isBot: true,
        connected: true,
        botTakeover: false,
        isHost: false,
        cardCount: 3,
        finished: false,
        finishPlace: null,
        isLoser: false,
        unoCalled: false,
        unoVulnerable: false,
      },
    ],
    spectators: [],
    scoreboard: {},
    you: { id: "me", name: "You", isHost: true, isSpectator: false },
    serverTime: 1000,
    game: {
      phase: "playing",
      handSize: 3 as 7,
      seatOrder: ["me", "bot1", "bot2"],
      currentPlayerId: "me",
      direction: 1,
      topCard: card("open", "blue", 4),
      currentColor: "blue",
      drawPileCount: 98,
      pendingDraw: 0,
      pendingDrawType: null,
      hasDrawnThisTurn: false,
      bonusCardId: null,
      awaitingColorChoice: false,
      unoVulnerablePlayerId: null,
      finishOrder: [],
      loserId: null,
      turnNumber: 1,
      turnDeadline: 31000,
      autoEndPending: false,
      myHand,
      playableCardIds: ["b7"],
      lastEvents: [{ type: "game_started" }],
      eventSeq: 1,
      ...overrides,
    },
  };
}

describe("PresentationStore & state transitions", () => {
  it("beginDealState hides spoilers (empty discard, 0 seat counts, full deck, isDealing=true)", () => {
    const room = makeRoom();
    const state = beginDealState(room);

    expect(state.isDealing).toBe(true);
    expect(state.myHand).toEqual([]);
    expect(state.discardStack).toEqual([]);
    expect(state.currentColor).toBeNull();
    expect(state.currentPlayerId).toBeNull();
    expect(state.seatCounts).toEqual({ me: 0, bot1: 0, bot2: 0 });
    expect(state.drawPileCount).toBe(98 + 9 + 1); // 108
  });

  it("commits dealt cards one by one into sorted slots and matches server after opening flip", () => {
    const room = makeRoom();
    let state = beginDealState(room);

    // Reserve & commit my cards out of order to verify sorted insertion
    const sorted = room.game!.myHand;
    state = reserveMyCard(state, sorted[2], sorted);
    expect(state.myHand.map((c) => c.id)).toEqual(["b7"]);
    expect(state.incomingCardIds).toEqual(["b7"]);

    state = reserveMyCard(state, sorted[0], sorted);
    expect(state.myHand.map((c) => c.id)).toEqual(["r2", "b7"]);
    expect(state.incomingCardIds).toEqual(["b7", "r2"]);

    state = commitMyCard(state, "r2");
    expect(state.incomingCardIds).toEqual(["b7"]);

    state = reserveMyCard(state, sorted[1], sorted);
    expect(state.myHand.map((c) => c.id)).toEqual(["r2", "y5", "b7"]);
    state = commitMyCard(state, "b7");
    state = commitMyCard(state, "y5");

    // Step opponents & deck count
    for (let i = 0; i < 3; i++) {
      state = stepSeatCount(state, "me", 1);
      state = stepSeatCount(state, "bot1", 1);
      state = stepSeatCount(state, "bot2", 1);
      state = stepDrawPile(state, -3);
    }

    // Flip opening card
    state = commitOpeningCard(state, room.game!.topCard, "blue", "me", room.game!.drawPileCount);
    expect(presentedMatchesServer(state, room)).toBe(true);
  });

  it("keeps previous top card during play flight and caps real discard history at MAX_DISCARD_HISTORY", () => {
    const room = makeRoom();
    let state = buildSnapState(room);

    const played1 = card("p1", "blue", 8);
    state = removeMyCard(state, "b7");
    // Top card is still "open" until commitPlayedCard fires on landing
    expect(state.discardStack[state.discardStack.length - 1].id).toBe("open");
    expect(state.myHand.map((c) => c.id)).toEqual(["r2", "y5"]);

    state = commitPlayedCard(state, played1, { color: "blue", pendingDraw: 0, pendingDrawType: null });
    expect(state.discardStack.map((c) => c.id)).toEqual(["open", "p1"]);

    // Add more plays and verify history cap
    for (let i = 2; i <= 6; i++) {
      state = commitPlayedCard(state, card(`p${i}`, "red", i));
    }
    expect(state.discardStack.length).toBe(MAX_DISCARD_HISTORY);
    expect(state.discardStack[state.discardStack.length - 1].id).toBe("p6");
  });

  it("prevents duplicate/lost cards when reserving, committing, and snapping on reconnect", () => {
    const room = makeRoom();
    const store = new PresentationStore();
    store.snap(room);

    const drawn = card("g3", "green", 3);
    const nextHand = [room.game!.myHand[0], room.game!.myHand[1], drawn, room.game!.myHand[2]];
    const updatedRoom = makeRoom({ myHand: nextHand, drawPileCount: 97 });

    store.update((p) => stepDrawPile(p, -1));
    store.update((p) => reserveMyCard(p, drawn, nextHand));
    // Reserving same card twice must not duplicate
    store.update((p) => reserveMyCard(p, drawn, nextHand));
    expect(store.getSnapshot()!.myHand.map((c) => c.id)).toEqual(["r2", "y5", "g3", "b7"]);
    expect(store.getSnapshot()!.incomingCardIds).toEqual(["g3"]);

    // Simulate reconnect snap mid-flight: must match server state 1:1 with no stuck incoming IDs
    store.snap(updatedRoom);
    expect(presentedMatchesServer(store.getSnapshot()!, updatedRoom)).toBe(true);
    expect(store.getSnapshot()!.incomingCardIds).toEqual([]);
  });

  it("handles wild color commit and reshuffle collapsing under-cards", () => {
    const room = makeRoom();
    let state = buildSnapState(room);
    const wildCard: Card = { id: "w1", color: "wild", kind: "wild" };
    state = commitPlayedCard(state, wildCard);
    state = commitColor(state, "green");
    expect(state.currentColor).toBe("green");
    expect(state.discardStack[state.discardStack.length - 1].chosenColor).toBe("green");

    state = commitReshuffle(state, 52);
    expect(state.discardStack.length).toBe(1);
    expect(state.discardStack[0].id).toBe("w1");
    expect(state.drawPileCount).toBe(52);
  });
});
