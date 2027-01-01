import { describe, expect, it } from "vitest";
import {
  callUno,
  Card,
  catchUno,
  chooseColor,
  countAllCards,
  createGame,
  createStandardDeck,
  drawCard,
  finishAutoEnd,
  GameState,
  getCurrentPlayerId,
  getPlayableCardIds,
  handleTimeout,
  passTurn,
  playCard,
  takePenalty,
} from "../engine";
import { chooseBotAction } from "../bots";

/** Seeded PRNG (mulberry32) for reproducible tests. */
function makeRng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s += 0x6d2b79f5;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Build a controlled state for deterministic rule testing. */
function makeTestState(overrides: Partial<GameState>): GameState {
  const base: GameState = {
    phase: "playing",
    handSize: 7,
    seatOrder: ["p1", "p2", "p3"],
    players: {
      p1: { id: "p1", hand: [], finished: false, unoCalled: false },
      p2: { id: "p2", hand: [], finished: false, unoCalled: false },
      p3: { id: "p3", hand: [], finished: false, unoCalled: false },
    },
    currentIndex: 0,
    direction: 1,
    drawPile: [
      { id: "d1", color: "blue", kind: "number", number: 5 },
      { id: "d2", color: "green", kind: "number", number: 6 },
      { id: "d3", color: "yellow", kind: "number", number: 7 },
      { id: "d4", color: "red", kind: "number", number: 8 },
      { id: "d5", color: "blue", kind: "number", number: 9 },
      { id: "d6", color: "green", kind: "number", number: 1 },
      { id: "d7", color: "yellow", kind: "number", number: 2 },
      { id: "d8", color: "red", kind: "number", number: 3 },
      { id: "d9", color: "blue", kind: "number", number: 4 },
      { id: "d10", color: "green", kind: "number", number: 0 },
    ],
    discardPile: [{ id: "top", color: "red", kind: "number", number: 4 }],
    currentColor: "red",
    pendingDraw: 0,
    pendingDrawType: null,
    hasDrawnThisTurn: false,
    bonusCardId: null,
    awaitingColorChoice: false,
    unoVulnerablePlayerId: null,
    finishOrder: [],
    loserId: null,
    nextCardSeq: 500,
    turnNumber: 1,
    autoEndPending: false,
    lastEvents: [],
  };
  return { ...base, ...overrides };
}

describe("Deck & Setup", () => {
  it("creates a standard 108-card deck with unique IDs", () => {
    const { cards, nextSeq } = createStandardDeck(1);
    expect(cards).toHaveLength(108);
    expect(nextSeq).toBe(109);
    const ids = new Set(cards.map((c) => c.id));
    expect(ids.size).toBe(108);

    for (const color of ["red", "yellow", "green", "blue"] as const) {
      const colored = cards.filter((c) => c.color === color);
      expect(colored).toHaveLength(25);
      expect(colored.filter((c) => c.kind === "number" && c.number === 0)).toHaveLength(1);
      for (let n = 1; n <= 9; n++) {
        expect(colored.filter((c) => c.kind === "number" && c.number === n)).toHaveLength(2);
      }
      expect(colored.filter((c) => c.kind === "skip")).toHaveLength(2);
      expect(colored.filter((c) => c.kind === "reverse")).toHaveLength(2);
      expect(colored.filter((c) => c.kind === "draw2")).toHaveLength(2);
    }
    expect(cards.filter((c) => c.kind === "wild")).toHaveLength(4);
    expect(cards.filter((c) => c.kind === "wild4")).toHaveLength(4);
  });

  it("opening card is always a number card across 300 games", () => {
    for (let i = 0; i < 300; i++) {
      const rng = makeRng(i + 100);
      const count = 2 + (i % 6);
      const ids = Array.from({ length: count }, (_, k) => `p${k + 1}`);
      const handSize = ([6, 7, 8] as const)[i % 3];
      const state = createGame(ids, handSize, rng);

      const top = state.discardPile[0];
      expect(top.kind).toBe("number");
      expect(top.color).not.toBe("wild");
      expect(state.currentColor).toBe(top.color);
      expect(countAllCards(state)).toBe(108);
      for (const id of ids) {
        expect(state.players[id].hand).toHaveLength(handSize);
      }
    }
  });
});

describe("Draw stacks (+2 and +4, no mixing)", () => {
  it("stacks three +2 cards of different colors to total 6, rejects +4 on +2", () => {
    const state = makeTestState({
      players: {
        p1: {
          id: "p1",
          hand: [
            { id: "r2", color: "red", kind: "draw2" },
            { id: "r9", color: "red", kind: "number", number: 9 },
          ],
          finished: false,
          unoCalled: false,
        },
        p2: {
          id: "p2",
          hand: [
            { id: "b2", color: "blue", kind: "draw2" },
            { id: "w4", color: "wild", kind: "wild4" },
          ],
          finished: false,
          unoCalled: false,
        },
        p3: {
          id: "p3",
          hand: [
            { id: "g2", color: "green", kind: "draw2" },
            { id: "g1", color: "green", kind: "number", number: 1 },
          ],
          finished: false,
          unoCalled: false,
        },
      },
    });

    // p1 plays red +2
    let res = playCard(state, "p1", "r2");
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.state.pendingDraw).toBe(2);
    expect(res.state.pendingDrawType).toBe("draw2");
    expect(getCurrentPlayerId(res.state)).toBe("p2");

    // p2 CANNOT play wild +4 on +2
    const mixAttempt = playCard(res.state, "p2", "w4", "yellow");
    expect(mixAttempt.ok).toBe(false);

    // p2 stacks blue +2 (different color is legal during chain!)
    res = playCard(res.state, "p2", "b2");
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.state.pendingDraw).toBe(4);
    expect(getCurrentPlayerId(res.state)).toBe("p3");

    // p3 stacks green +2
    res = playCard(res.state, "p3", "g2");
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.state.pendingDraw).toBe(6);
    expect(res.state.pendingDrawType).toBe("draw2");
    expect(getCurrentPlayerId(res.state)).toBe("p1");
  });

  it("stacks two +4 cards to total 8, rejects +2 on +4", () => {
    const state = makeTestState({
      players: {
        p1: {
          id: "p1",
          hand: [
            { id: "w4a", color: "wild", kind: "wild4" },
            { id: "r1", color: "red", kind: "number", number: 1 },
          ],
          finished: false,
          unoCalled: false,
        },
        p2: {
          id: "p2",
          hand: [
            { id: "w4b", color: "wild", kind: "wild4" },
            { id: "g2", color: "green", kind: "draw2" },
          ],
          finished: false,
          unoCalled: false,
        },
        p3: {
          id: "p3",
          hand: [{ id: "y1", color: "yellow", kind: "number", number: 1 }],
          finished: false,
          unoCalled: false,
        },
      },
    });

    let res = playCard(state, "p1", "w4a", "green");
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.state.pendingDraw).toBe(4);
    expect(res.state.pendingDrawType).toBe("wild4");
    expect(res.state.currentColor).toBe("green");

    // Cannot mix +2 on +4
    expect(playCard(res.state, "p2", "g2").ok).toBe(false);

    // Can stack +4 on +4
    res = playCard(res.state, "p2", "w4b", "blue");
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.state.pendingDraw).toBe(8);
    expect(res.state.currentColor).toBe("blue");
  });
});

describe("Penalty rules (+2 skips turn vs +4 keeps turn)", () => {
  it("on +2 / +2 chain: draws full penalty and immediately skips the player's turn", () => {
    const state = makeTestState({
      discardPile: [{ id: "top", color: "red", kind: "draw2" }],
      currentColor: "red",
      pendingDraw: 4,
      pendingDrawType: "draw2",
      drawPile: [
        { id: "pen4", color: "red", kind: "number", number: 5 },
        { id: "pen3", color: "green", kind: "number", number: 6 },
        { id: "pen2", color: "blue", kind: "number", number: 1 },
        { id: "pen1", color: "yellow", kind: "number", number: 2 },
      ],
      players: {
        p1: {
          id: "p1",
          hand: [{ id: "old_legal", color: "red", kind: "number", number: 9 }],
          finished: false,
          unoCalled: false,
        },
        p2: {
          id: "p2",
          hand: [{ id: "p2c", color: "green", kind: "number", number: 3 }],
          finished: false,
          unoCalled: false,
        },
        p3: {
          id: "p3",
          hand: [{ id: "p3c", color: "blue", kind: "number", number: 3 }],
          finished: false,
          unoCalled: false,
        },
      },
    });

    const res = takePenalty(state, "p1");
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.state.pendingDraw).toBe(0);
    expect(res.state.pendingDrawType).toBeNull();
    // 1 starting + 4 penalty = 5 (no extra bonus card on +2)
    expect(res.state.players.p1.hand).toHaveLength(5);
    expect(res.state.bonusCardId).toBeNull();
    expect(res.state.autoEndPending).toBe(false);
    // Turn is skipped immediately to p2
    expect(getCurrentPlayerId(res.state)).toBe("p2");
    expect(res.events.some((e) => e.type === "penalty_taken" && e.skipped === true)).toBe(true);
    expect(res.events.some((e) => e.type === "player_skipped" && e.targetId === "p1")).toBe(true);
  });

  it("on +4 / +4 chain: draws full penalty and KEEPS turn so any legal card can be played", () => {
    const state = makeTestState({
      discardPile: [{ id: "top", color: "wild", kind: "wild4", chosenColor: "red" }],
      currentColor: "red",
      pendingDraw: 8,
      pendingDrawType: "wild4",
      drawPile: [
        { id: "pen8", color: "blue", kind: "number", number: 8 },
        { id: "pen7", color: "green", kind: "number", number: 7 },
        { id: "pen6", color: "yellow", kind: "number", number: 6 },
        { id: "pen5", color: "blue", kind: "number", number: 5 },
        { id: "pen4", color: "green", kind: "number", number: 4 },
        { id: "pen3", color: "yellow", kind: "number", number: 3 },
        { id: "pen2", color: "blue", kind: "number", number: 1 },
        { id: "pen1", color: "red", kind: "number", number: 2 },
      ],
      players: {
        p1: {
          id: "p1",
          hand: [{ id: "old_red", color: "red", kind: "number", number: 9 }],
          finished: false,
          unoCalled: false,
        },
        p2: {
          id: "p2",
          hand: [{ id: "p2c", color: "green", kind: "number", number: 3 }],
          finished: false,
          unoCalled: false,
        },
        p3: {
          id: "p3",
          hand: [{ id: "p3c", color: "blue", kind: "number", number: 3 }],
          finished: false,
          unoCalled: false,
        },
      },
    });

    const res = takePenalty(state, "p1");
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.state.pendingDraw).toBe(0);
    expect(res.state.pendingDrawType).toBeNull();
    // 1 starting + 8 penalty = 9
    expect(res.state.players.p1.hand).toHaveLength(9);
    // Turn stays on p1 — NOT skipped, no bonus lock!
    expect(getCurrentPlayerId(res.state)).toBe("p1");
    expect(res.state.bonusCardId).toBeNull();
    expect(res.state.hasDrawnThisTurn).toBe(true);
    expect(res.state.autoEndPending).toBe(false);
    expect(res.events.some((e) => e.type === "penalty_taken" && e.skipped === false)).toBe(true);

    // Can play ANY legal card (old_red OR pen1)!
    const playable = getPlayableCardIds(res.state, "p1");
    expect(playable).toContain("old_red");
    expect(playable).toContain("pen1");

    const played = playCard(res.state, "p1", "old_red");
    expect(played.ok).toBe(true);
    if (!played.ok) return;
    expect(getCurrentPlayerId(played.state)).toBe("p2");
  });

  it("on +4: sets autoEndPending when player holds NO legal card after drawing penalty", () => {
    const state = makeTestState({
      discardPile: [{ id: "top", color: "wild", kind: "wild4", chosenColor: "red" }],
      currentColor: "red",
      pendingDraw: 4,
      pendingDrawType: "wild4",
      drawPile: [
        { id: "pen4", color: "blue", kind: "number", number: 7 },
        { id: "pen3", color: "green", kind: "number", number: 6 },
        { id: "pen2", color: "blue", kind: "number", number: 1 },
        { id: "pen1", color: "yellow", kind: "number", number: 2 },
      ],
      players: {
        p1: {
          id: "p1",
          hand: [{ id: "old_blue", color: "blue", kind: "number", number: 9 }],
          finished: false,
          unoCalled: false,
        },
        p2: {
          id: "p2",
          hand: [{ id: "p2c", color: "green", kind: "number", number: 3 }],
          finished: false,
          unoCalled: false,
        },
        p3: {
          id: "p3",
          hand: [{ id: "p3c", color: "blue", kind: "number", number: 3 }],
          finished: false,
          unoCalled: false,
        },
      },
    });

    const res = takePenalty(state, "p1");
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.state.players.p1.hand).toHaveLength(5);
    expect(res.state.autoEndPending).toBe(true);
    expect(getPlayableCardIds(res.state, "p1")).toEqual([]);

    const ended = finishAutoEnd(res.state);
    expect(ended.ok).toBe(true);
    if (!ended.ok) return;
    expect(getCurrentPlayerId(ended.state)).toBe("p2");
  });
});

describe("Draw by choice", () => {
  it("allows drawing even with a playable card, then playing either old or new card, only once per turn", () => {
    const state = makeTestState({
      drawPile: [{ id: "new_blue", color: "blue", kind: "number", number: 4 }],
      players: {
        p1: {
          id: "p1",
          hand: [{ id: "old_red", color: "red", kind: "number", number: 1 }],
          finished: false,
          unoCalled: false,
        },
        p2: {
          id: "p2",
          hand: [{ id: "p2c", color: "green", kind: "number", number: 2 }],
          finished: false,
          unoCalled: false,
        },
        p3: {
          id: "p3",
          hand: [{ id: "p3c", color: "yellow", kind: "number", number: 2 }],
          finished: false,
          unoCalled: false,
        },
      },
    });

    const drawn = drawCard(state, "p1");
    expect(drawn.ok).toBe(true);
    if (!drawn.ok) return;
    expect(drawn.state.hasDrawnThisTurn).toBe(true);
    expect(drawn.state.autoEndPending).toBe(false);

    // Cannot draw twice
    expect(drawCard(drawn.state, "p1").ok).toBe(false);

    // Can play OLD card
    expect(playCard(drawn.state, "p1", "old_red").ok).toBe(true);
    // Can play NEW card
    expect(playCard(drawn.state, "p1", "new_blue").ok).toBe(true);
    // Can pass turn
    const passed = passTurn(drawn.state, "p1");
    expect(passed.ok).toBe(true);
    if (!passed.ok) return;
    expect(getCurrentPlayerId(passed.state)).toBe("p2");
  });
});

describe("Reverse and Skip with 2 active players", () => {
  it("Reverse acts like Skip with 2 active players (actor plays again)", () => {
    const state = makeTestState({
      seatOrder: ["p1", "p2"],
      players: {
        p1: {
          id: "p1",
          hand: [
            { id: "rev", color: "red", kind: "reverse" },
            { id: "sk", color: "red", kind: "skip" },
            { id: "n1", color: "red", kind: "number", number: 1 },
          ],
          finished: false,
          unoCalled: false,
        },
        p2: {
          id: "p2",
          hand: [{ id: "p2c", color: "blue", kind: "number", number: 2 }],
          finished: false,
          unoCalled: false,
        },
      },
    });

    let res = playCard(state, "p1", "rev");
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.state.direction).toBe(-1);
    expect(getCurrentPlayerId(res.state)).toBe("p1");

    res = playCard(res.state, "p1", "sk");
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(getCurrentPlayerId(res.state)).toBe("p1");
  });
});

describe("Finishing with an action card & single loser", () => {
  it("applies +2 from finishing player to next active player and continues until one loser remains", () => {
    const state = makeTestState({
      seatOrder: ["p1", "p2", "p3"],
      players: {
        p1: {
          id: "p1",
          hand: [{ id: "last_d2", color: "red", kind: "draw2" }],
          finished: false,
          unoCalled: true,
        },
        p2: {
          id: "p2",
          hand: [{ id: "p2_d2", color: "green", kind: "draw2" }],
          finished: false,
          unoCalled: true,
        },
        p3: {
          id: "p3",
          hand: [
            { id: "p3a", color: "yellow", kind: "number", number: 1 },
            { id: "p3b", color: "blue", kind: "number", number: 2 },
          ],
          finished: false,
          unoCalled: false,
        },
      },
    });

    // p1 finishes with +2 -> p2 must face +2
    const res1 = playCard(state, "p1", "last_d2");
    expect(res1.ok).toBe(true);
    if (!res1.ok) return;
    expect(res1.state.phase).toBe("playing");
    expect(res1.state.finishOrder).toEqual(["p1"]);
    expect(res1.state.players.p1.finished).toBe(true);
    expect(res1.state.pendingDraw).toBe(2);
    expect(getCurrentPlayerId(res1.state)).toBe("p2");

    // p2 finishes with +2 -> only p3 remains active, so game finishes with p3 as loser!
    const res2 = playCard(res1.state, "p2", "p2_d2");
    expect(res2.ok).toBe(true);
    if (!res2.ok) return;
    expect(res2.state.phase).toBe("finished");
    expect(res2.state.finishOrder).toEqual(["p1", "p2"]);
    expect(res2.state.loserId).toBe("p3");
  });
});

describe("Deck exhaustion: reshuffle mid-penalty and fresh 108-card deck", () => {
  it("reshuffles discard pile mid-penalty and clears wild chosenColor", () => {
    const state = makeTestState({
      discardPile: [
        { id: "w_old", color: "wild", kind: "wild", chosenColor: "green" },
        { id: "r2_old", color: "red", kind: "number", number: 2 },
        { id: "top", color: "red", kind: "draw2" },
      ],
      currentColor: "red",
      pendingDraw: 4,
      pendingDrawType: "draw2",
      drawPile: [{ id: "last", color: "blue", kind: "number", number: 1 }],
      players: {
        p1: {
          id: "p1",
          hand: [{ id: "h1", color: "yellow", kind: "number", number: 3 }],
          finished: false,
          unoCalled: false,
        },
        p2: {
          id: "p2",
          hand: [{ id: "h2", color: "green", kind: "number", number: 4 }],
          finished: false,
          unoCalled: false,
        },
        p3: {
          id: "p3",
          hand: [{ id: "h3", color: "blue", kind: "number", number: 5 }],
          finished: false,
          unoCalled: false,
        },
      },
    });

    const res = takePenalty(state, "p1");
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    // Drew 4 penalty cards. Total deck had 1 + 2 reshuffled = 3, so fresh 108-card deck was also added!
    expect(res.state.players.p1.hand).toHaveLength(5);
    expect(res.events.some((e) => e.type === "deck_reshuffled")).toBe(true);
    expect(res.events.some((e) => e.type === "fresh_deck_added")).toBe(true);

    // Every single card across the state has a unique ID
    const allCards: Card[] = [
      ...res.state.drawPile,
      ...res.state.discardPile,
      ...res.state.seatOrder.flatMap((id) => res.state.players[id].hand),
    ];
    const idSet = new Set(allCards.map((c) => c.id));
    expect(idSet.size).toBe(allCards.length);

    // The reshuffled wild card lost its chosenColor
    const oldWild = allCards.find((c) => c.id === "w_old");
    expect(oldWild).toBeDefined();
    expect(oldWild?.chosenColor).toBeUndefined();
  });
});

describe("UNO call and catch", () => {
  it("allows pre-calling UNO before playing second-to-last card", () => {
    const state = makeTestState({
      players: {
        p1: {
          id: "p1",
          hand: [
            { id: "c1", color: "red", kind: "number", number: 1 },
            { id: "c2", color: "red", kind: "number", number: 2 },
          ],
          finished: false,
          unoCalled: false,
        },
        p2: {
          id: "p2",
          hand: [{ id: "p2c", color: "green", kind: "number", number: 3 }],
          finished: false,
          unoCalled: false,
        },
        p3: {
          id: "p3",
          hand: [{ id: "p3c", color: "blue", kind: "number", number: 3 }],
          finished: false,
          unoCalled: false,
        },
      },
    });

    const called = callUno(state, "p1");
    expect(called.ok).toBe(true);
    if (!called.ok) return;

    const played = playCard(called.state, "p1", "c1");
    expect(played.ok).toBe(true);
    if (!played.ok) return;

    expect(played.state.unoVulnerablePlayerId).toBeNull();
    expect(catchUno(played.state, "p2").ok).toBe(false);
  });

  it("exposes Catch window when UNO is not called, penalizes 2 cards, and closes after next player acts", () => {
    const state = makeTestState({
      players: {
        p1: {
          id: "p1",
          hand: [
            { id: "c1", color: "red", kind: "number", number: 1 },
            { id: "c2", color: "red", kind: "number", number: 2 },
          ],
          finished: false,
          unoCalled: false,
        },
        p2: {
          id: "p2",
          hand: [
            { id: "p2c", color: "red", kind: "number", number: 3 },
            { id: "p2d", color: "green", kind: "number", number: 3 },
            { id: "p2e", color: "yellow", kind: "number", number: 6 },
          ],
          finished: false,
          unoCalled: false,
        },
        p3: {
          id: "p3",
          hand: [{ id: "p3c", color: "blue", kind: "number", number: 3 }],
          finished: false,
          unoCalled: false,
        },
      },
    });

    const played = playCard(state, "p1", "c1");
    expect(played.ok).toBe(true);
    if (!played.ok) return;
    expect(played.state.unoVulnerablePlayerId).toBe("p1");

    // Path A: p2 catches p1 -> p1 draws 2 cards
    const caught = catchUno(played.state, "p2");
    expect(caught.ok).toBe(true);
    if (!caught.ok) return;
    expect(caught.state.players.p1.hand).toHaveLength(3);
    expect(caught.state.unoVulnerablePlayerId).toBeNull();

    // Path B: p1 calls UNO just after playing -> safe
    const postCalled = callUno(played.state, "p1");
    expect(postCalled.ok).toBe(true);
    if (!postCalled.ok) return;
    expect(postCalled.state.unoVulnerablePlayerId).toBeNull();

    // Path C: p2 acts without catching -> window closes
    const nextAct = playCard(played.state, "p2", "p2c");
    expect(nextAct.ok).toBe(true);
    if (!nextAct.ok) return;
    expect(nextAct.state.unoVulnerablePlayerId).toBeNull();
  });
});

describe("Timeouts and two-step Wild color choice", () => {
  it("timeout on awaitingColorChoice chooses most held color", () => {
    const state = makeTestState({
      players: {
        p1: {
          id: "p1",
          hand: [
            { id: "w", color: "wild", kind: "wild" },
            { id: "b1", color: "blue", kind: "number", number: 1 },
            { id: "b2", color: "blue", kind: "number", number: 2 },
            { id: "r1", color: "red", kind: "number", number: 3 },
          ],
          finished: false,
          unoCalled: false,
        },
        p2: {
          id: "p2",
          hand: [{ id: "g1", color: "green", kind: "number", number: 1 }],
          finished: false,
          unoCalled: false,
        },
        p3: {
          id: "p3",
          hand: [{ id: "y1", color: "yellow", kind: "number", number: 1 }],
          finished: false,
          unoCalled: false,
        },
      },
    });

    const played = playCard(state, "p1", "w");
    expect(played.ok).toBe(true);
    if (!played.ok) return;
    expect(played.state.awaitingColorChoice).toBe(true);

    const timedOut = handleTimeout(played.state);
    expect(timedOut.ok).toBe(true);
    if (!timedOut.ok) return;
    expect(timedOut.state.currentColor).toBe("blue");
    expect(timedOut.state.awaitingColorChoice).toBe(false);
    expect(getCurrentPlayerId(timedOut.state)).toBe("p2");

    // Manual chooseColor also works
    const manual = chooseColor(played.state, "p1", "yellow");
    expect(manual.ok).toBe(true);
    if (!manual.ok) return;
    expect(manual.state.currentColor).toBe("yellow");
  });

  it("timeout facing a +2 stack draws penalty and skips turn ONCE (no double-skip)", () => {
    const state = makeTestState({
      discardPile: [{ id: "top", color: "red", kind: "draw2" }],
      currentColor: "red",
      pendingDraw: 2,
      pendingDrawType: "draw2",
      drawPile: [
        { id: "extra", color: "red", kind: "number", number: 5 },
        { id: "pen2", color: "blue", kind: "number", number: 1 },
        { id: "pen1", color: "yellow", kind: "number", number: 2 },
      ],
      players: {
        p1: {
          id: "p1",
          hand: [],
          finished: false,
          unoCalled: false,
        },
        p2: {
          id: "p2",
          hand: [{ id: "g1", color: "green", kind: "number", number: 1 }],
          finished: false,
          unoCalled: false,
        },
        p3: {
          id: "p3",
          hand: [{ id: "y1", color: "yellow", kind: "number", number: 1 }],
          finished: false,
          unoCalled: false,
        },
      },
    });

    const timedOut = handleTimeout(state);
    expect(timedOut.ok).toBe(true);
    if (!timedOut.ok) return;
    expect(timedOut.state.players.p1.hand).toHaveLength(2);
    expect(timedOut.state.pendingDraw).toBe(0);
    expect(timedOut.state.bonusCardId).toBeNull();
    // Must land on p2 (NOT p3!)
    expect(getCurrentPlayerId(timedOut.state)).toBe("p2");
  });
});

describe("Audit regression tests", () => {
  it("blocks pre-calling UNO with 2 cards when no card is playable or turn is auto-ending", () => {
    const unplayableState = makeTestState({
      discardPile: [{ id: "top", color: "red", kind: "number", number: 4 }],
      currentColor: "red",
      players: {
        p1: {
          id: "p1",
          hand: [
            { id: "b1", color: "blue", kind: "number", number: 1 },
            { id: "g2", color: "green", kind: "number", number: 2 },
          ],
          finished: false,
          unoCalled: false,
        },
        p2: {
          id: "p2",
          hand: [{ id: "r1", color: "red", kind: "number", number: 1 }],
          finished: false,
          unoCalled: false,
        },
        p3: {
          id: "p3",
          hand: [{ id: "y1", color: "yellow", kind: "number", number: 1 }],
          finished: false,
          unoCalled: false,
        },
      },
    });
    expect(callUno(unplayableState, "p1").ok).toBe(false);

    const autoEndState = makeTestState({
      autoEndPending: true,
      players: {
        p1: {
          id: "p1",
          hand: [
            { id: "r1", color: "red", kind: "number", number: 1 },
            { id: "g2", color: "green", kind: "number", number: 2 },
          ],
          finished: false,
          unoCalled: false,
        },
        p2: {
          id: "p2",
          hand: [{ id: "b1", color: "blue", kind: "number", number: 1 }],
          finished: false,
          unoCalled: false,
        },
        p3: {
          id: "p3",
          hand: [{ id: "y1", color: "yellow", kind: "number", number: 1 }],
          finished: false,
          unoCalled: false,
        },
      },
    });
    expect(callUno(autoEndState, "p1").ok).toBe(false);
  });

  it("emits turn_passed (not bonus_kept) when auto-ending an unplayable +4 penalty turn", () => {
    const state = makeTestState({
      discardPile: [{ id: "top", color: "wild", kind: "wild4", chosenColor: "red" }],
      currentColor: "red",
      pendingDraw: 4,
      pendingDrawType: "wild4",
      drawPile: [
        { id: "pen4", color: "blue", kind: "number", number: 7 },
        { id: "pen3", color: "green", kind: "number", number: 6 },
        { id: "pen2", color: "yellow", kind: "number", number: 2 },
        { id: "pen1", color: "green", kind: "number", number: 3 },
      ],
      players: {
        p1: { id: "p1", hand: [], finished: false, unoCalled: false },
        p2: {
          id: "p2",
          hand: [{ id: "g1", color: "green", kind: "number", number: 1 }],
          finished: false,
          unoCalled: false,
        },
        p3: {
          id: "p3",
          hand: [{ id: "y1", color: "yellow", kind: "number", number: 1 }],
          finished: false,
          unoCalled: false,
        },
      },
    });

    const pen = takePenalty(state, "p1");
    expect(pen.ok).toBe(true);
    if (!pen.ok) return;
    expect(pen.state.autoEndPending).toBe(true);

    const ended = finishAutoEnd(pen.state);
    expect(ended.ok).toBe(true);
    if (!ended.ok) return;
    expect(ended.events.some((e) => e.type === "turn_passed")).toBe(true);
    expect(ended.events.some((e) => e.type === "bonus_kept")).toBe(false);
  });

  it("Smart bot pre-calls UNO before stacking its second-to-last +2 or +4 card", () => {
    const state2 = makeTestState({
      discardPile: [{ id: "top", color: "red", kind: "draw2" }],
      currentColor: "red",
      pendingDraw: 2,
      pendingDrawType: "draw2",
      players: {
        p1: {
          id: "p1",
          hand: [
            { id: "b2", color: "blue", kind: "draw2" },
            { id: "y5", color: "yellow", kind: "number", number: 5 },
          ],
          finished: false,
          unoCalled: false,
        },
        p2: {
          id: "p2",
          hand: [{ id: "g1", color: "green", kind: "number", number: 1 }],
          finished: false,
          unoCalled: false,
        },
        p3: {
          id: "p3",
          hand: [{ id: "r1", color: "red", kind: "number", number: 1 }],
          finished: false,
          unoCalled: false,
        },
      },
    });

    let calls = 0;
    for (let i = 0; i < 100; i++) {
      const action = chooseBotAction(state2, "p1", "smart", makeRng(i + 1));
      if (action?.type === "call_uno") calls++;
    }
    expect(calls).toBeGreaterThan(80);
  });
});
