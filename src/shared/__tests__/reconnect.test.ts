import { describe, expect, it } from "vitest";
import { createGame, getCurrentPlayerId } from "../engine";
import {
  advanceRoomTimers,
  computeNextAlarmAt,
  DISCONNECT_TAKEOVER_MS,
  ensureHostWithGrace,
  HOST_GRACE_MS,
  ROOM_TTL_MS,
  syncTurnTimers,
  TimerRoom,
  TURN_TIMEOUT_MS,
} from "../../server/timerLogic";

function makeRng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s += 0x6d2b79f5;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeRoom(now: number, seed = 42): TimerRoom {
  const rng = makeRng(seed);
  const game = createGame(["human", "bot1"], 7, rng);
  game.currentIndex = game.seatOrder.indexOf("human");
  return {
    status: "playing",
    hostId: "human",
    settings: { botDifficulty: "smart" },
    members: [
      { id: "human", isBot: false, isSpectator: false, disconnectedAt: null, botTakeover: false },
      { id: "bot1", isBot: true, isSpectator: false, disconnectedAt: null, botTakeover: false },
    ],
    game,
    turnDeadline: now + TURN_TIMEOUT_MS,
    botActionAt: null,
    autoEndAt: null,
    cleanupAt: now + ROOM_TTL_MS,
  };
}

function makeTwoHumanLobby(now: number): TimerRoom {
  return {
    status: "lobby",
    hostId: "host",
    settings: { botDifficulty: "smart" },
    members: [
      { id: "host", isBot: false, isSpectator: false, disconnectedAt: null, botTakeover: false },
      { id: "friend", isBot: false, isSpectator: false, disconnectedAt: null, botTakeover: false },
    ],
    game: null,
    turnDeadline: null,
    botActionAt: null,
    autoEndAt: null,
    cleanupAt: now + ROOM_TTL_MS,
  };
}

describe("Reconnect & Durable Object timer logic", () => {
  it("clears stale botActionAt on a human turn so turnDeadline is never starved", () => {
    const now = 1_000_000;
    const room = makeRoom(now);
    room.botActionAt = now - 500;
    room.turnDeadline = now - 10;

    const adv = advanceRoomTimers(room, now, { rng: makeRng(7) });
    expect(adv.dirty).toBe(true);
    expect(adv.broadcast).toBe(true);
    // Human timed out -> stale botActionAt cleared, turn advanced to bot1, new future botActionAt scheduled
    expect(getCurrentPlayerId(room.game!)).toBe("bot1");
    expect(room.turnDeadline).toBe(now + TURN_TIMEOUT_MS);
    expect(room.botActionAt).toBeGreaterThan(now);
  });

  it("keeps the EXACT remaining turn time when a player refreshes/reconnects before deadline", () => {
    const start = 1_000_000;
    const room = makeRoom(start);
    const originalDeadline = room.turnDeadline!; // start + 30_000

    // Player disconnects at +5s, reconnects at +11s (19s still remaining)
    room.members[0].disconnectedAt = start + 5_000;
    const reconnectAt = start + 11_000;

    advanceRoomTimers(room, reconnectAt, {
      connectedIds: new Set(["human"]),
      rng: makeRng(7),
    });

    // Deadline must NOT have been pushed forward — exact 19s left!
    expect(room.turnDeadline).toBe(originalDeadline);
    expect(room.turnDeadline! - reconnectAt).toBe(19_000);
    expect(getCurrentPlayerId(room.game!)).toBe("human");
    expect(room.members[0].botTakeover).toBe(false);
  });

  it("applies normal timeout rules (and 15s takeover) if deadline passed while disconnected", () => {
    const start = 1_000_000;
    const room = makeRoom(start);
    const startingHandLen = room.game!.players.human.hand.length;

    // Player disconnects at start, stays gone past both 15s takeover and 30s turn timeout
    room.members[0].disconnectedAt = start;
    const reconnectAt = start + TURN_TIMEOUT_MS + 2_000;

    const adv = advanceRoomTimers(room, reconnectAt, {
      connectedIds: new Set(["human"]),
      rng: makeRng(7),
    });

    expect(adv.dirty).toBe(true);
    expect(adv.broadcast).toBe(true);
    // 15s takeover was applied
    expect(room.members[0].botTakeover).toBe(true);
    // Normal timeout rule ran: drew 1 card and ended turn -> now bot1's turn with fresh 30s deadline
    expect(room.game!.players.human.hand.length).toBe(startingHandLen + 1);
    expect(getCurrentPlayerId(room.game!)).toBe("bot1");
    expect(room.turnDeadline).toBe(reconnectAt + TURN_TIMEOUT_MS);
  });

  it("applies normal timeout on a pending draw stack when deadline passed while disconnected", () => {
    const start = 1_000_000;
    const room = makeRoom(start);
    room.game!.pendingDraw = 4;
    room.game!.pendingDrawType = "draw2";
    const startingHandLen = room.game!.players.human.hand.length;

    room.members[0].disconnectedAt = start;
    const reconnectAt = start + TURN_TIMEOUT_MS + 100;

    advanceRoomTimers(room, reconnectAt, {
      connectedIds: new Set(["human"]),
      rng: makeRng(7),
    });

    // Timeout on +4 (draw2) stack: draws 4 penalty cards, clears stack, skips turn once (no double-skip!)
    expect(room.game!.pendingDraw).toBe(0);
    expect(room.game!.players.human.hand.length).toBe(startingHandLen + 4);
    expect(getCurrentPlayerId(room.game!)).toBe("bot1");
  });

  it("persists botTakeover and schedules botActionAt after 15s disconnect, then executes bot move", () => {
    const start = 1_000_000;
    const room = makeRoom(start);
    room.members[0].disconnectedAt = start;

    const t1 = start + DISCONNECT_TAKEOVER_MS;
    const adv1 = advanceRoomTimers(room, t1, { rng: makeRng(11) });
    expect(adv1.dirty).toBe(true);
    expect(adv1.broadcast).toBe(true);
    expect(room.members[0].botTakeover).toBe(true);
    expect(room.botActionAt).not.toBeNull();
    expect(room.botActionAt!).toBeGreaterThan(t1);

    const t2 = room.botActionAt!;
    const prevTurn = room.game!.turnNumber;
    const adv2 = advanceRoomTimers(room, t2, { rng: makeRng(11) });
    expect(adv2.dirty).toBe(true);
    expect(adv2.broadcast).toBe(true);
    expect(
      room.game!.turnNumber !== prevTurn ||
        room.game!.hasDrawnThisTurn ||
        room.game!.players.human.unoCalled
    ).toBe(true);
  });

  it("does NOT transfer host on a quick page refresh (<15s), in lobby or game", () => {
    const start = 1_000_000;
    const lobby = makeTwoHumanLobby(start);

    // Host disconnects (quick refresh) while friend is still connected
    lobby.members[0].disconnectedAt = start;
    const connected = new Set(["friend"]);

    // At +5s (<15s grace period), host MUST stay on "host"
    const changedEarly = ensureHostWithGrace(lobby, connected, start + 5_000);
    expect(changedEarly).toBe(false);
    expect(lobby.hostId).toBe("host");

    // Alarm MUST be scheduled for disconnectedAt + 15s even in lobby
    expect(computeNextAlarmAt(lobby, start + 5_000, connected)).toBe(start + HOST_GRACE_MS);

    // Same at +14.9s
    expect(ensureHostWithGrace(lobby, connected, start + HOST_GRACE_MS - 100)).toBe(false);
    expect(lobby.hostId).toBe("host");

    // Host reconnects at +1.2s and clears disconnectedAt -> keeps host
    lobby.members[0].disconnectedAt = null;
    expect(ensureHostWithGrace(lobby, new Set(["host", "friend"]), start + 1_200)).toBe(false);
    expect(lobby.hostId).toBe("host");
  });

  it("transfers host to another connected human after 15s disconnect (in lobby via advanceRoomTimers)", () => {
    const start = 1_000_000;
    const lobby = makeTwoHumanLobby(start);
    lobby.members[0].disconnectedAt = start;
    const connected = new Set(["friend"]);

    // Right at +15s: alarm runs advanceRoomTimers -> transfers host cleanly to friend
    const adv = advanceRoomTimers(lobby, start + HOST_GRACE_MS, { connectedIds: connected });
    expect(adv.dirty).toBe(true);
    expect(adv.broadcast).toBe(true);
    expect(lobby.hostId).toBe("friend");
  });

  it("does not push an overdue botActionAt forward in syncTurnTimers", () => {
    const now = 1_000_000;
    const room = makeRoom(now);
    room.game!.currentIndex = room.game!.seatOrder.indexOf("bot1");
    room.botActionAt = now - 200;

    syncTurnTimers(room, now, makeRng(1));
    expect(room.botActionAt).toBe(now - 200);
    expect(computeNextAlarmAt(room, now)).toBe(now + 50);
  });

  it("executes overdue bot turn immediately on human reconnect after hibernation", () => {
    const now = 1_000_000;
    const room = makeRoom(now);
    room.game!.currentIndex = room.game!.seatOrder.indexOf("bot1");
    room.botActionAt = now - 2000;

    const adv = advanceRoomTimers(room, now, {
      connectedIds: new Set(["human"]),
      rng: makeRng(5),
    });

    expect(adv.dirty).toBe(true);
    expect(adv.broadcast).toBe(true);
    expect(room.turnDeadline!).toBeGreaterThan(now);
  });

  it("expires room cleanly after 24 hours of inactivity", () => {
    const now = 1_000_000;
    const room = makeRoom(now);
    const adv = advanceRoomTimers(room, room.cleanupAt + 1);
    expect(adv.expired).toBe(true);
  });

  it("NEVER spins the DO alarm every 50ms when a solo host disconnects and stays gone", () => {
    const start = 1_000_000;
    const room = makeRoom(start);
    room.status = "finished";
    room.game!.phase = "finished";
    room.turnDeadline = null;
    room.botActionAt = null;
    room.autoEndAt = null;
    // Only human host disconnected 20 seconds ago; no other human is connected
    room.members[0].disconnectedAt = start - 20_000;

    const nextAlarm = computeNextAlarmAt(room, start, new Set());
    // Must sleep until cleanupAt (24h later), NOT start + 50!
    expect(nextAlarm).toBe(room.cleanupAt);
  });

  it("sleeps until cleanupAt in a finished lobby when no other human can take host", () => {
    const start = 1_000_000;
    const lobby = makeTwoHumanLobby(start);
    lobby.members[0].disconnectedAt = start - 30_000;
    lobby.members[1].disconnectedAt = start - 10_000;

    const nextAlarm = computeNextAlarmAt(lobby, start, new Set());
    expect(nextAlarm).toBe(lobby.cleanupAt);
  });
});
