import { chooseBotAction } from "../shared/bots";
import {
  BotDifficulty,
  callUno,
  catchUno,
  chooseColor,
  drawCard,
  finishAutoEnd,
  GameState,
  getCurrentPlayerId,
  handleTimeout,
  passTurn,
  playCard,
  takePenalty,
} from "../shared/engine";

export const TURN_TIMEOUT_MS = 30_000;
export const DISCONNECT_TAKEOVER_MS = 15_000;
export const HOST_GRACE_MS = 15_000;
export const AUTO_END_DELAY_MS = 1600;
export const ROOM_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours of inactivity

export interface TimerMember {
  id: string;
  isBot: boolean;
  isSpectator: boolean;
  disconnectedAt: number | null;
  botTakeover: boolean;
}

export interface TimerRoom {
  status: "lobby" | "playing" | "finished";
  hostId?: string | null;
  settings: {
    botDifficulty: BotDifficulty;
  };
  members: TimerMember[];
  game: GameState | null;
  turnDeadline: number | null;
  botActionAt: number | null;
  autoEndAt: number | null;
  cleanupAt: number;
  eventSeq?: number;
}

export function randomBotDelayMs(rng: () => number = Math.random): number {
  return 1800 + Math.floor(rng() * 900); // 1.8s to 2.7s
}

/**
 * Ensures timer fields match the current game state WITHOUT pushing an already-due
 * deadline into the future (so alarms fire promptly).
 * Clears stale botActionAt if the active player is a connected human.
 */
export function syncTurnTimers(
  room: TimerRoom,
  now: number,
  rng: () => number = Math.random
): boolean {
  let dirty = false;

  if (room.status !== "playing" || !room.game || room.game.phase !== "playing") {
    if (room.turnDeadline !== null || room.botActionAt !== null || room.autoEndAt !== null) {
      room.turnDeadline = null;
      room.botActionAt = null;
      room.autoEndAt = null;
      dirty = true;
    }
    return dirty;
  }

  const game = room.game;
  const currentId = getCurrentPlayerId(game);
  const current = room.members.find((m) => m.id === currentId);

  if (game.autoEndPending) {
    if (room.autoEndAt === null) {
      room.autoEndAt = now + AUTO_END_DELAY_MS;
      dirty = true;
    }
    if (room.botActionAt !== null) {
      room.botActionAt = null;
      dirty = true;
    }
    if (room.turnDeadline !== null) {
      room.turnDeadline = null;
      dirty = true;
    }
    return dirty;
  }

  if (room.autoEndAt !== null) {
    room.autoEndAt = null;
    dirty = true;
  }

  if (room.turnDeadline === null) {
    room.turnDeadline = now + TURN_TIMEOUT_MS;
    dirty = true;
  }

  const shouldBotAct = Boolean(current && (current.isBot || current.botTakeover));
  if (shouldBotAct) {
    if (room.botActionAt === null) {
      room.botActionAt = now + randomBotDelayMs(rng);
      dirty = true;
    }
  } else if (room.botActionAt !== null) {
    // Crucial: never leave a stale botActionAt on a human turn (it could starve turnDeadline).
    room.botActionAt = null;
    dirty = true;
  }

  return dirty;
}

/**
 * Keep host on the current human for HOST_GRACE_MS (15s) after disconnect so quick
 * page refreshes never transfer host. Transfers to another connected human once
 * the grace window expires (or if no host exists).
 */
export function ensureHostWithGrace(
  room: TimerRoom,
  connectedIds: Set<string>,
  now: number
): boolean {
  const currentHost = room.hostId
    ? room.members.find((m) => m.id === room.hostId)
    : undefined;

  if (currentHost && !currentHost.isBot && !currentHost.isSpectator) {
    if (connectedIds.has(currentHost.id)) {
      return false;
    }
    // Wait 15 seconds before transferring host on disconnect
    if (
      currentHost.disconnectedAt !== null &&
      now < currentHost.disconnectedAt + HOST_GRACE_MS
    ) {
      return false;
    }
  }

  const prevHostId = room.hostId ?? null;
  const nextSeated = room.members.find(
    (m) => !m.isBot && !m.isSpectator && connectedIds.has(m.id)
  );
  if (nextSeated) {
    room.hostId = nextSeated.id;
    return room.hostId !== prevHostId;
  }
  const nextHuman = room.members.find((m) => !m.isBot && connectedIds.has(m.id));
  if (nextHuman) {
    room.hostId = nextHuman.id;
    return room.hostId !== prevHostId;
  }
  // If nobody else is connected, keep the existing host (if still a human)
  if (currentHost && !currentHost.isBot) {
    return false;
  }
  const anyHuman = room.members.find((m) => !m.isBot && !m.isSpectator);
  room.hostId = anyHuman ? anyHuman.id : null;
  return room.hostId !== prevHostId;
}

/** Compute the nearest future (or immediate) Durable Object alarm timestamp. */
export function computeNextAlarmAt(
  room: TimerRoom,
  now: number,
  connectedIds?: Set<string>
): number {
  const candidates: number[] = [];
  if (Number.isFinite(room.cleanupAt)) {
    candidates.push(room.cleanupAt);
  } else {
    candidates.push(now + ROOM_TTL_MS);
  }

  // Schedule host grace transfer deadline ONLY while it is still in the future
  // AND there is another connected human to transfer host to.
  // (Without this guard, a disconnected solo host spun the DO alarm every 50ms!)
  if (room.hostId && connectedIds) {
    const host = room.members.find((m) => m.id === room.hostId);
    const hasOtherConnectedHuman = room.members.some(
      (m) => !m.isBot && m.id !== room.hostId && connectedIds.has(m.id)
    );
    if (
      host &&
      !host.isBot &&
      host.disconnectedAt !== null &&
      !connectedIds.has(host.id) &&
      hasOtherConnectedHuman
    ) {
      candidates.push(host.disconnectedAt + HOST_GRACE_MS);
    }
  }

  if (room.status === "playing" && room.game?.phase === "playing") {
    if (room.autoEndAt !== null) candidates.push(room.autoEndAt);
    if (room.botActionAt !== null) candidates.push(room.botActionAt);
    if (room.turnDeadline !== null) candidates.push(room.turnDeadline);

    for (const m of room.members) {
      if (
        !m.isBot &&
        !m.isSpectator &&
        m.disconnectedAt !== null &&
        !m.botTakeover &&
        (!connectedIds || !connectedIds.has(m.id))
      ) {
        candidates.push(m.disconnectedAt + DISCONNECT_TAKEOVER_MS);
      }
    }
  }

  const nextAt = Math.min(...candidates);
  return Math.max(nextAt, now + 50);
}

export interface AdvanceResult {
  /** Whether any persisted room state (game, takeover, or timer fields) changed. */
  dirty: boolean;
  /** Whether clients should receive a state broadcast. */
  broadcast: boolean;
  /** Whether the game transitioned from playing -> finished (so scoreboard must be recorded). */
  justFinished: boolean;
  /** Whether the room expired due to 24h inactivity and should be deleted. */
  expired: boolean;
}

/**
 * Advances all due timers (disconnect takeover, auto-end, bot move, 30s turn timeout).
 * Safe to call from both `alarm()` AND `join` (reconnect after hibernation) so a client
 * NEVER receives a frozen 0s timer.
 */
export function advanceRoomTimers(
  room: TimerRoom,
  now: number,
  options: {
    connectedIds?: Set<string>;
    rng?: () => number;
  } = {}
): AdvanceResult {
  const rng = options.rng ?? Math.random;
  const result: AdvanceResult = {
    dirty: false,
    broadcast: false,
    justFinished: false,
    expired: false,
  };

  if (now >= room.cleanupAt) {
    result.expired = true;
    return result;
  }

  // Always check 15s host grace period (works in lobby, playing, and finished states)
  if (options.connectedIds && ensureHostWithGrace(room, options.connectedIds, now)) {
    result.dirty = true;
    result.broadcast = true;
  }

  if (room.status !== "playing" || !room.game || room.game.phase !== "playing") {
    if (syncTurnTimers(room, now, rng)) {
      result.dirty = true;
    }
    return result;
  }

  // 1. Check 15s disconnect takeover for absent humans
  for (const m of room.members) {
    if (
      !m.isBot &&
      !m.isSpectator &&
      m.disconnectedAt !== null &&
      !m.botTakeover &&
      now >= m.disconnectedAt + DISCONNECT_TAKEOVER_MS
    ) {
      m.botTakeover = true;
      result.dirty = true;
      result.broadcast = true;
    }
  }

  // Clear stale botActionAt before checking turn actions so a human turn can never be starved.
  const currentId = getCurrentPlayerId(room.game);
  const current = room.members.find((m) => m.id === currentId);
  const currentIsBotControlled = Boolean(current && (current.isBot || current.botTakeover));
  if (!currentIsBotControlled && room.botActionAt !== null) {
    room.botActionAt = null;
    result.dirty = true;
  }

  const applyGameUpdate = (nextGame: GameState, prevTurn: number) => {
    room.game = nextGame;
    room.eventSeq = (room.eventSeq ?? 0) + 1;
    result.dirty = true;
    result.broadcast = true;
    if (nextGame.phase === "finished") {
      room.status = "finished";
      room.turnDeadline = null;
      room.botActionAt = null;
      room.autoEndAt = null;
      result.justFinished = true;
    } else if (nextGame.turnNumber !== prevTurn) {
      room.turnDeadline = now + TURN_TIMEOUT_MS;
      room.botActionAt = null;
      room.autoEndAt = null;
    }
  };

  // 2. Auto-end delay after drawing unplayable card or unplayable bonus card
  if (room.game.autoEndPending && room.autoEndAt !== null && now >= room.autoEndAt) {
    const prevTurn = room.game.turnNumber;
    const res = finishAutoEnd(room.game);
    if (res.ok) {
      applyGameUpdate(res.state, prevTurn);
    } else {
      room.autoEndAt = null;
      result.dirty = true;
    }
  }
  // 3. Bot action (or bot takeover for disconnected human)
  else if (
    currentIsBotControlled &&
    room.botActionAt !== null &&
    now >= room.botActionAt
  ) {
    // Occasionally let a smart bot catch an exposed human before moving (optional safe no-op if none)
    if (room.game.unoVulnerablePlayerId && room.game.unoVulnerablePlayerId !== currentId && rng() < 0.2) {
      const catchRes = catchUno(room.game, currentId, rng);
      if (catchRes.ok) {
        room.game = catchRes.state;
        result.dirty = true;
        result.broadcast = true;
      }
    }

    const action = chooseBotAction(
      room.game,
      currentId,
      room.settings.botDifficulty,
      rng
    );
    if (action) {
      const prevTurn = room.game.turnNumber;
      const res = (() => {
        switch (action.type) {
          case "call_uno":
            return callUno(room.game!, currentId);
          case "play_card":
            return playCard(room.game!, currentId, action.cardId, action.chosenColor);
          case "choose_color":
            return chooseColor(room.game!, currentId, action.color);
          case "draw_card":
            return drawCard(room.game!, currentId, rng);
          case "take_penalty":
            return takePenalty(room.game!, currentId, rng);
          case "pass_turn":
            return passTurn(room.game!, currentId);
        }
      })();
      if (res.ok) {
        room.botActionAt = null;
        applyGameUpdate(res.state, prevTurn);
      } else {
        // Fallback: reschedule cleanly instead of stalling forever
        room.botActionAt = now + randomBotDelayMs(rng);
        result.dirty = true;
      }
    } else {
      room.botActionAt = null;
      result.dirty = true;
    }
  }
  // 4. 30-second turn timeout — ALWAYS apply normal timeout rules if deadline passed
  // (a player must never gain time by disconnecting/reconnecting).
  else if (room.turnDeadline !== null && now >= room.turnDeadline) {
    const prevTurn = room.game.turnNumber;
    const res = handleTimeout(room.game, rng);
    if (res.ok) {
      applyGameUpdate(res.state, prevTurn);
    } else {
      room.turnDeadline = now + TURN_TIMEOUT_MS;
      result.dirty = true;
    }
  }

  // Ensure timers are populated for the active state (e.g., after takeover or turn advance)
  if (syncTurnTimers(room, now, rng)) {
    result.dirty = true;
  }

  return result;
}
