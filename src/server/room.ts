import { DurableObject } from "cloudflare:workers";
import {
  BotDifficulty,
  callUno,
  catchUno,
  chooseColor,
  createGame,
  drawCard,
  GameState,
  getCurrentPlayerId,
  getPlayableCardIds,
  getTopCard,
  HandSize,
  passTurn,
  playCard,
  sortHand,
  takePenalty,
} from "../shared/engine";
import {
  ALLOWED_EMOJIS,
  ClientGameView,
  RoomSeatView,
  RoomStateView,
  ScoreEntry,
  ServerMessage,
} from "../shared/protocol";
import type { Env } from "./index";
import {
  advanceRoomTimers,
  computeNextAlarmAt,
  ensureHostWithGrace,
  ROOM_TTL_MS,
  syncTurnTimers,
  TURN_TIMEOUT_MS,
} from "./timerLogic";

const MAX_SEATS = 7;
const MAX_SPECTATORS = 12;
const MAX_TOKEN_LEN = 128;
const REACTION_WINDOW_MS = 5_000;
const REACTION_MAX_IN_WINDOW = 4;
const MSG_WINDOW_MS = 3_000;
const MSG_MAX_IN_WINDOW = 25;

const BOT_NAMES = [
  "Spark",
  "Nova",
  "Kiko",
  "Vega",
  "Zest",
  "Milo",
  "Pip",
  "Echo",
  "Dash",
  "Luna",
];

interface StoredMember {
  id: string;
  token: string;
  name: string;
  isBot: boolean;
  isSpectator: boolean;
  disconnectedAt: number | null; // epoch ms when last socket closed
  botTakeover: boolean; // true after 15s disconnected while playing
  joinedAt: number;
}

interface StoredRoom {
  code: string;
  createdAt: number;
  lastActivityAt: number;
  status: "lobby" | "playing" | "finished";
  isSolo: boolean;
  hostId: string | null;
  settings: {
    handSize: HandSize;
    botDifficulty: BotDifficulty;
  };
  members: StoredMember[];
  scoreboard: Record<string, ScoreEntry>;
  game: GameState | null;
  /** Timers (epoch ms) driven by a single Durable Object alarm. */
  turnDeadline: number | null;
  botActionAt: number | null;
  autoEndAt: number | null;
  cleanupAt: number;
  botCounter: number;
  eventSeq?: number;
}

interface SocketAttachment {
  memberId: string | null;
  roomCode?: string;
  rxTimestamps?: number[];
  msgTimestamps?: number[];
}

function allowRate(
  timestamps: number[] | undefined,
  now: number,
  windowMs: number,
  max: number
): { ok: boolean; next: number[] } {
  const fresh = (timestamps ?? []).filter((t) => now - t < windowMs);
  if (fresh.length >= max) return { ok: false, next: fresh };
  fresh.push(now);
  return { ok: true, next: fresh };
}

function sanitizeName(raw: string): string {
  const cleaned = raw.replace(/[\r\n\t]+/g, " ").trim().slice(0, 16);
  return cleaned.length > 0 ? cleaned : "Player";
}

function deduplicateName(base: string, existingNames: string[]): string {
  const lower = new Set(existingNames.map((n) => n.toLowerCase()));
  if (!lower.has(base.toLowerCase())) return base;
  for (let i = 2; i < 100; i++) {
    const suffix = ` ${i}`;
    const candidate = base.slice(0, 16 - suffix.length) + suffix;
    if (!lower.has(candidate.toLowerCase())) return candidate;
  }
  return base.slice(0, 16);
}

function makeId(prefix = "p"): string {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${prefix}_${hex}`;
}

function isValidCloseCode(code: number): boolean {
  return code === 1000 || code === 1001 || (code >= 3000 && code <= 4999);
}

export class GameRoom extends DurableObject<Env> {
  private room: StoredRoom | null = null;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.ctx.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS room_state (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        data TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      )
    `);
    this.loadRoom();
  }

  private loadRoom() {
    if (this.room) return;
    const rows = this.ctx.storage.sql
      .exec<{ data: string }>("SELECT data FROM room_state WHERE id = 1")
      .toArray();
    if (rows.length > 0) {
      try {
        this.room = JSON.parse(rows[0].data) as StoredRoom;
      } catch {
        this.room = null;
      }
    }
  }

  private saveRoom(touchActivity = true) {
    if (!this.room) return;
    const now = Date.now();
    if (touchActivity) {
      this.room.lastActivityAt = now;
      this.room.cleanupAt = now + ROOM_TTL_MS;
    }
    this.ctx.storage.sql.exec(
      `INSERT INTO room_state (id, data, updated_at)
       VALUES (1, ?, ?)
       ON CONFLICT(id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`,
      JSON.stringify(this.room),
      now
    );
  }

  private ensureRoom(code = "LOCAL"): StoredRoom {
    if (!this.room) {
      const now = Date.now();
      this.room = {
        code,
        createdAt: now,
        lastActivityAt: now,
        status: "lobby",
        isSolo: false,
        hostId: null,
        settings: { handSize: 7, botDifficulty: "smart" },
        members: [],
        scoreboard: {},
        game: null,
        turnDeadline: null,
        botActionAt: null,
        autoEndAt: null,
        cleanupAt: now + ROOM_TTL_MS,
        botCounter: 0,
      };
      this.saveRoom();
    }
    return this.room;
  }

  private getConnectedMemberIds(): Set<string> {
    const ids = new Set<string>();
    for (const ws of this.ctx.getWebSockets()) {
      const att = ws.deserializeAttachment() as SocketAttachment | null;
      if (att?.memberId) ids.add(att.memberId);
    }
    return ids;
  }

  private getMemberById(room: StoredRoom, id: string): StoredMember | undefined {
    return room.members.find((m) => m.id === id);
  }

  private getSeatedMembers(room: StoredRoom): StoredMember[] {
    return room.members.filter((m) => !m.isSpectator);
  }

  private addBot(room: StoredRoom): StoredMember | null {
    if (this.getSeatedMembers(room).length >= MAX_SEATS) return null;
    const usedNames = room.members.map((m) => m.name);
    const baseName = BOT_NAMES[room.botCounter % BOT_NAMES.length];
    room.botCounter++;
    const name = deduplicateName(baseName, usedNames);
    const id = makeId("bot");
    const bot: StoredMember = {
      id,
      token: makeId("bt"),
      name,
      isBot: true,
      isSpectator: false,
      disconnectedAt: null,
      botTakeover: false,
      joinedAt: Date.now(),
    };
    room.members.push(bot);
    return bot;
  }

  private ensureHost(room: StoredRoom, now = Date.now()) {
    ensureHostWithGrace(room, this.getConnectedMemberIds(), now);
  }

  private recordScoreboard(room: StoredRoom, game: GameState) {
    for (const id of game.finishOrder) {
      const m = this.getMemberById(room, id);
      if (!m) continue;
      const entry = room.scoreboard[id] ?? {
        name: m.name,
        wins: 0,
        losses: 0,
        isBot: m.isBot,
      };
      entry.name = m.name;
      entry.wins += 1;
      room.scoreboard[id] = entry;
    }
    if (game.loserId) {
      const m = this.getMemberById(room, game.loserId);
      if (m) {
        const entry = room.scoreboard[game.loserId] ?? {
          name: m.name,
          wins: 0,
          losses: 0,
          isBot: m.isBot,
        };
        entry.name = m.name;
        entry.losses += 1;
        room.scoreboard[game.loserId] = entry;
      }
    }
  }

  private syncTurnTimers(room: StoredRoom, now = Date.now()) {
    syncTurnTimers(room, now);
  }

  private async scheduleNextAlarm() {
    if (!this.room) return;
    const nextAt = computeNextAlarmAt(
      this.room,
      Date.now(),
      this.getConnectedMemberIds()
    );
    await this.ctx.storage.setAlarm(nextAt);
  }

  private startGame(room: StoredRoom) {
    // Promote spectators into empty seats before starting
    let seatedCount = this.getSeatedMembers(room).length;
    for (const m of room.members) {
      if (m.isSpectator && seatedCount < MAX_SEATS) {
        m.isSpectator = false;
        seatedCount++;
      }
    }

    const seated = this.getSeatedMembers(room);
    if (seated.length < 2) return;

    const playerIds = seated.map((m) => m.id);
    const game = createGame(playerIds, room.settings.handSize);

    room.game = game;
    room.eventSeq = (room.eventSeq ?? 0) + 1;
    room.status = "playing";
    room.turnDeadline = Date.now() + TURN_TIMEOUT_MS;
    room.autoEndAt = null;
    room.botActionAt = null;

    // Reset takeover flags for connected humans
    const connected = this.getConnectedMemberIds();
    for (const m of seated) {
      if (!m.isBot) {
        if (connected.has(m.id)) {
          m.disconnectedAt = null;
          m.botTakeover = false;
        }
      }
    }

    this.syncTurnTimers(room);
    this.saveRoom();
  }

  private afterGameMutation(room: StoredRoom, prevTurnNumber: number) {
    if (!room.game) return;
    room.eventSeq = (room.eventSeq ?? 0) + 1;
    if (room.game.phase === "finished" && room.status !== "finished") {
      room.status = "finished";
      room.turnDeadline = null;
      room.botActionAt = null;
      room.autoEndAt = null;
      this.recordScoreboard(room, room.game);
    } else if (room.game.turnNumber !== prevTurnNumber) {
      room.turnDeadline = Date.now() + TURN_TIMEOUT_MS;
      room.botActionAt = null;
      room.autoEndAt = null;
      this.syncTurnTimers(room);
    } else {
      this.syncTurnTimers(room);
    }
    this.saveRoom();
  }

  private buildViewFor(room: StoredRoom, memberId: string): RoomStateView {
    const connected = this.getConnectedMemberIds();
    const me = this.getMemberById(room, memberId);
    const game = room.game;

    const seats: RoomSeatView[] = this.getSeatedMembers(room).map((m) => {
      const pState = game?.players[m.id];
      const finishIdx = game ? game.finishOrder.indexOf(m.id) : -1;
      return {
        id: m.id,
        name: m.name,
        isBot: m.isBot,
        connected: m.isBot || connected.has(m.id),
        botTakeover: m.botTakeover,
        isHost: room.hostId === m.id,
        cardCount: pState ? pState.hand.length : 0,
        finished: pState ? pState.finished : false,
        finishPlace: finishIdx >= 0 ? finishIdx + 1 : null,
        isLoser: game ? game.loserId === m.id : false,
        unoCalled: pState ? pState.unoCalled : false,
        unoVulnerable: game ? game.unoVulnerablePlayerId === m.id : false,
      };
    });

    const spectators = room.members
      .filter((m) => m.isSpectator)
      .map((m) => ({
        id: m.id,
        name: m.name,
        connected: connected.has(m.id),
      }));

    let gameView: ClientGameView | null = null;
    if (game) {
      const myPlayer = game.players[memberId];
      const isSeatedInGame = Boolean(myPlayer && !me?.isSpectator);
      const myHand = isSeatedInGame ? sortHand(myPlayer.hand) : [];
      const playableCardIds = isSeatedInGame ? getPlayableCardIds(game, memberId) : [];

      gameView = {
        phase: game.phase,
        handSize: game.handSize,
        seatOrder: game.seatOrder,
        currentPlayerId: getCurrentPlayerId(game),
        direction: game.direction,
        topCard: getTopCard(game),
        currentColor: game.currentColor,
        drawPileCount: game.drawPile.length,
        pendingDraw: game.pendingDraw,
        pendingDrawType: game.pendingDrawType,
        hasDrawnThisTurn: game.hasDrawnThisTurn,
        bonusCardId:
          isSeatedInGame && getCurrentPlayerId(game) === memberId
            ? game.bonusCardId
            : null,
        awaitingColorChoice: game.awaitingColorChoice,
        unoVulnerablePlayerId: game.unoVulnerablePlayerId,
        finishOrder: game.finishOrder,
        loserId: game.loserId,
        turnNumber: game.turnNumber,
        turnDeadline: room.turnDeadline,
        autoEndPending: game.autoEndPending,
        myHand,
        playableCardIds,
        lastEvents: game.lastEvents,
        eventSeq: room.eventSeq ?? 0,
      };
    }

    return {
      code: room.code,
      status: room.status,
      isSolo: room.isSolo,
      hostId: room.hostId,
      settings: room.settings,
      seats,
      spectators,
      scoreboard: room.scoreboard,
      game: gameView,
      you: {
        id: memberId,
        name: me?.name ?? "Guest",
        isHost: room.hostId === memberId,
        isSpectator: me?.isSpectator ?? true,
      },
      serverTime: Date.now(),
    };
  }

  private broadcastState() {
    if (!this.room) return;
    for (const ws of this.ctx.getWebSockets()) {
      const att = ws.deserializeAttachment() as SocketAttachment | null;
      if (!att?.memberId) continue;
      const msg: ServerMessage = {
        type: "state",
        state: this.buildViewFor(this.room, att.memberId),
      };
      try {
        ws.send(JSON.stringify(msg));
      } catch {
        // Socket may be closing
      }
    }
  }

  private broadcastRaw(msg: ServerMessage) {
    const text = JSON.stringify(msg);
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.send(text);
      } catch {
        // ignore closed sockets
      }
    }
  }

  private sendError(ws: WebSocket, message: string) {
    try {
      ws.send(JSON.stringify({ type: "error", message } satisfies ServerMessage));
    } catch {
      // ignore
    }
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/init" && request.method === "POST") {
      const body = (await request.json()) as {
        code: string;
        solo?: boolean;
        botCount?: number;
        botDifficulty?: BotDifficulty;
        handSize?: HandSize;
        hostName?: string;
        hostToken?: string;
      };
      const code = (body.code || "ROOM").toUpperCase();
      const room = this.ensureRoom(code);

      if (body.handSize === 6 || body.handSize === 7 || body.handSize === 8) {
        room.settings.handSize = body.handSize;
      }
      if (body.botDifficulty === "easy" || body.botDifficulty === "smart") {
        room.settings.botDifficulty = body.botDifficulty;
      }

      if (body.solo) {
        room.isSolo = true;
        const botCount = Math.min(6, Math.max(1, Number(body.botCount) || 3));
        // If hostToken/name provided, pre-seat the solo player and auto-start when they connect
        if (body.hostToken) {
          const id = makeId("p");
          const name = sanitizeName(body.hostName || "You");
          room.members.push({
            id,
            token: body.hostToken,
            name,
            isBot: false,
            isSpectator: false,
            disconnectedAt: null,
            botTakeover: false,
            joinedAt: Date.now(),
          });
          room.hostId = id;
        }
        for (let i = 0; i < botCount; i++) {
          this.addBot(room);
        }
        if (body.hostToken && this.getSeatedMembers(room).length >= 2) {
          this.startGame(room);
        }
      }

      this.saveRoom();
      await this.scheduleNextAlarm();
      return Response.json({ ok: true, code: room.code });
    }

    if (url.pathname === "/info") {
      if (!this.room) {
        return Response.json({ exists: false }, { status: 404 });
      }
      return Response.json({
        exists: true,
        code: this.room.code,
        status: this.room.status,
        seatCount: this.getSeatedMembers(this.room).length,
        isSolo: this.room.isSolo,
      });
    }

    if (url.pathname === "/ws") {
      // Never allow creating phantom "LOCAL" rooms via WS to an uninitialized code
      this.loadRoom();
      if (!this.room) {
        return new Response("Room not found", { status: 404 });
      }
      const codeParam = url.searchParams.get("code")?.toUpperCase();
      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);
      this.ctx.acceptWebSocket(server);
      server.serializeAttachment({
        memberId: null,
        roomCode: codeParam || this.room.code,
        rxTimestamps: [],
        msgTimestamps: [],
      } satisfies SocketAttachment);
      return new Response(null, { status: 101, webSocket: client });
    }

    return new Response("Not found", { status: 404 });
  }

  async webSocketMessage(ws: WebSocket, message: ArrayBuffer | string): Promise<void> {
    const raw = typeof message === "string" ? message : new TextDecoder().decode(message);
    if (raw.length > 4096) {
      this.sendError(ws, "Message too large.");
      return;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      this.sendError(ws, "Invalid message format.");
      return;
    }

    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      this.sendError(ws, "Invalid message payload.");
      return;
    }

    const data = parsed as Record<string, unknown> & { type?: unknown };
    if (typeof data.type !== "string") {
      this.sendError(ws, "Missing message type.");
      return;
    }

    const nowMsg = Date.now();
    const att = (ws.deserializeAttachment() as SocketAttachment | null) ?? { memberId: null };

    // Allow ping without consuming game rate-limit budget (still light)
    if (data.type === "ping") {
      this.loadRoom();
      const room = this.room;
      let resync = false;
      if (room && (room.status === "playing" || room.hostId)) {
        const adv = advanceRoomTimers(room, nowMsg, {
          connectedIds: this.getConnectedMemberIds(),
        });
        if (adv.justFinished && room.game) {
          this.recordScoreboard(room, room.game);
        }
        if (adv.dirty) {
          this.saveRoom();
          await this.scheduleNextAlarm();
        }
        if (adv.broadcast) {
          resync = true;
        }
      }
      ws.send(JSON.stringify({ type: "pong", serverTime: nowMsg } satisfies ServerMessage));
      if (resync) {
        this.broadcastState();
      }
      return;
    }

    // Per-socket sliding-window message rate limit
    const msgRate = allowRate(att.msgTimestamps, nowMsg, MSG_WINDOW_MS, MSG_MAX_IN_WINDOW);
    att.msgTimestamps = msgRate.next;
    ws.serializeAttachment(att);
    if (!msgRate.ok) {
      this.sendError(ws, "Slow down — too many actions.");
      return;
    }

    this.loadRoom();
    if (!this.room) {
      this.sendError(ws, "Room not found or expired.");
      try { ws.close(4004, "Room not found"); } catch {}
      return;
    }
    const room = this.room;

    if (data.type === "join") {
      if (typeof data.token !== "string" || data.token.length < 1 || data.token.length > MAX_TOKEN_LEN) {
        this.sendError(ws, "Invalid player token.");
        return;
      }
      const token = data.token;
      const requestedName = sanitizeName(typeof data.name === "string" ? data.name : "Player");
      let member = room.members.find((m) => m.token === token);

      if (member) {
        // Defer clearing disconnectedAt until after advanceRoomTimers checks
        // whether 15s takeover / timeout / host grace elapsed while disconnected.
        if (typeof data.name === "string" && data.name.trim()) {
          const otherNames = room.members
            .filter((m) => m.id !== member!.id)
            .map((m) => m.name);
          member.name = deduplicateName(requestedName, otherNames);
        }
      } else {
        const otherNames = room.members.map((m) => m.name);
        const name = deduplicateName(requestedName, otherNames);
        const seatedCount = this.getSeatedMembers(room).length;
        const canSit = room.status === "lobby" && seatedCount < MAX_SEATS;
        if (!canSit) {
          const specCount = room.members.filter((m) => m.isSpectator).length;
          if (specCount >= MAX_SPECTATORS) {
            this.sendError(ws, "Room is full.");
            return;
          }
        }
        member = {
          id: makeId("p"),
          token,
          name,
          isBot: false,
          isSpectator: !canSit,
          disconnectedAt: null,
          botTakeover: false,
          joinedAt: Date.now(),
        };
        room.members.push(member);
      }

      // Close any stale duplicate sockets for same member
      for (const other of this.ctx.getWebSockets()) {
        if (other === ws) continue;
        const otherAtt = other.deserializeAttachment() as SocketAttachment | null;
        if (otherAtt?.memberId === member.id) {
          other.serializeAttachment({ memberId: null } satisfies SocketAttachment);
          try {
            other.close(4001, "Replaced by newer connection");
          } catch {
            // ignore
          }
        }
      }

      const now = Date.now();
      // FIRST check overdue timers AND host grace using pre-reconnect connectedIds
      // (so a host gone >15s cannot bypass grace expiry when alarm was slightly late).
      const connectedBeforeJoin = this.getConnectedMemberIds();
      const adv = advanceRoomTimers(room, now, { connectedIds: connectedBeforeJoin });
      if (adv.justFinished && room.game) {
        this.recordScoreboard(room, room.game);
      }

      // Bind this socket to memberId and clear disconnect flags since they are back
      ws.serializeAttachment({
        ...att,
        memberId: member.id,
      } satisfies SocketAttachment);
      member.disconnectedAt = null;
      member.botTakeover = false;
      this.ensureHost(room, now);
      this.syncTurnTimers(room, now);

      this.saveRoom();
      await this.scheduleNextAlarm();
      this.broadcastState();
      return;
    }

    if (!att.memberId) {
      this.sendError(ws, "Join the room first.");
      return;
    }

    const memberId = att.memberId;
    const member = this.getMemberById(room, memberId);
    if (!member) {
      this.sendError(ws, "Member not found.");
      return;
    }

    if (data.type === "reaction") {
      const rxRate = allowRate(att.rxTimestamps, nowMsg, REACTION_WINDOW_MS, REACTION_MAX_IN_WINDOW);
      att.rxTimestamps = rxRate.next;
      ws.serializeAttachment(att);
      if (!rxRate.ok) {
        this.sendError(ws, "Too many reactions — wait a second.");
        return;
      }
      if (typeof data.emoji === "string" && (ALLOWED_EMOJIS as readonly string[]).includes(data.emoji)) {
        this.broadcastRaw({
          type: "reaction",
          playerId: member.id,
          playerName: member.name,
          emoji: data.emoji,
          id: makeId("rx"),
        });
      }
      return;
    }

    // Lobby / host actions
    if (data.type === "update_settings") {
      if (room.hostId !== memberId) {
        this.sendError(ws, "Only the host can change settings.");
        return;
      }
      if (data.handSize === 6 || data.handSize === 7 || data.handSize === 8) {
        room.settings.handSize = data.handSize;
      }
      if (data.botDifficulty === "easy" || data.botDifficulty === "smart") {
        room.settings.botDifficulty = data.botDifficulty;
      }
      this.saveRoom();
      this.broadcastState();
      return;
    }

    if (data.type === "add_bot") {
      if (room.hostId !== memberId) {
        this.sendError(ws, "Only the host can add bots.");
        return;
      }
      if (room.status !== "lobby") {
        this.sendError(ws, "Cannot add bots during a game.");
        return;
      }
      if (!this.addBot(room)) {
        this.sendError(ws, "Room is full (max 7 seats).");
        return;
      }
      this.saveRoom();
      this.broadcastState();
      return;
    }

    if (data.type === "remove_bot") {
      if (room.hostId !== memberId) {
        this.sendError(ws, "Only the host can remove bots.");
        return;
      }
      if (room.status !== "lobby") {
        this.sendError(ws, "Cannot remove bots during a game.");
        return;
      }
      if (typeof data.botId !== "string") {
        this.sendError(ws, "Invalid bot ID.");
        return;
      }
      const idx = room.members.findIndex((m) => m.id === data.botId && m.isBot);
      if (idx >= 0) {
        room.members.splice(idx, 1);
        this.saveRoom();
        this.broadcastState();
      }
      return;
    }

    if (data.type === "return_to_lobby") {
      if (room.hostId !== memberId) {
        this.sendError(ws, "Only the host can return to the lobby.");
        return;
      }
      if (room.status !== "finished") {
        this.sendError(ws, "You can only return to the lobby after a game finishes.");
        return;
      }
      room.status = "lobby";
      room.game = null;
      room.turnDeadline = null;
      room.botActionAt = null;
      room.autoEndAt = null;
      let seatedCount = this.getSeatedMembers(room).length;
      for (const m of room.members) {
        if (m.isSpectator && seatedCount < MAX_SEATS) {
          m.isSpectator = false;
          seatedCount++;
        }
        m.botTakeover = false;
      }
      this.saveRoom();
      await this.scheduleNextAlarm();
      this.broadcastState();
      return;
    }

    if (data.type === "start_game" || data.type === "rematch") {
      if (room.hostId !== memberId) {
        this.sendError(ws, "Only the host can start the game.");
        return;
      }
      if (data.type === "start_game" && room.status !== "lobby") {
        return;
      }
      if (data.type === "rematch" && room.status !== "finished") {
        return;
      }
      if (this.getSeatedMembers(room).length + room.members.filter((m) => m.isSpectator).length < 2) {
        this.sendError(ws, "Need at least 2 players or bots to start.");
        return;
      }
      this.startGame(room);
      await this.scheduleNextAlarm();
      this.broadcastState();
      return;
    }

    // In-game actions — explicitly block spectators and validate payload types
    if (member.isSpectator) {
      this.sendError(ws, "Spectators cannot play actions.");
      return;
    }

    if (!room.game || room.status !== "playing") {
      this.sendError(ws, "No active game right now.");
      return;
    }

    const prevTurn = room.game.turnNumber;

    const result = (() => {
      switch (data.type) {
        case "play_card":
          if (typeof data.cardId !== "string") {
            return { ok: false as const, error: "Invalid card ID." };
          }
          if (
            data.chosenColor !== undefined &&
            data.chosenColor !== "red" &&
            data.chosenColor !== "yellow" &&
            data.chosenColor !== "green" &&
            data.chosenColor !== "blue"
          ) {
            return { ok: false as const, error: "Invalid color." };
          }
          return playCard(room.game!, memberId, data.cardId, data.chosenColor);
        case "choose_color":
          if (
            data.color !== "red" &&
            data.color !== "yellow" &&
            data.color !== "green" &&
            data.color !== "blue"
          ) {
            return { ok: false as const, error: "Invalid color." };
          }
          return chooseColor(room.game!, memberId, data.color);
        case "draw_card":
          return drawCard(room.game!, memberId);
        case "take_penalty":
          return takePenalty(room.game!, memberId);
        case "pass_turn":
          return passTurn(room.game!, memberId);
        case "call_uno":
          return callUno(room.game!, memberId);
        case "catch_uno":
          return catchUno(room.game!, memberId);
        default:
          return { ok: false as const, error: "Unknown action." };
      }
    })();

    if (!result.ok) {
      // Silently ignore harmless duplicate taps on a card that was just played onto the discard pile
      if (
        data.type === "play_card" &&
        typeof data.cardId === "string" &&
        result.error === "Card not in hand." &&
        room.game.discardPile.slice(-3).some((c) => c.id === data.cardId)
      ) {
        return;
      }
      this.sendError(ws, result.error);
      return;
    }

    room.game = result.state;
    this.afterGameMutation(room, prevTurn);
    await this.scheduleNextAlarm();
    this.broadcastState();
  }

  async webSocketClose(ws: WebSocket, code: number): Promise<void> {
    const att = ws.deserializeAttachment() as SocketAttachment | null;
    ws.serializeAttachment({ memberId: null } satisfies SocketAttachment);
    try {
      if (isValidCloseCode(code)) {
        ws.close(code);
      } else {
        ws.close(1000, "Closed");
      }
    } catch {
      // ignore already-closed socket
    }

    if (!att?.memberId || !this.room) return;
    const room = this.room;
    // Only mark disconnected if the member has no other active socket!
    const stillConnected = this.getConnectedMemberIds().has(att.memberId);
    const member = this.getMemberById(room, att.memberId);
    if (member && !member.isBot && !stillConnected) {
      member.disconnectedAt = Date.now();
    }
    this.ensureHost(room);
    this.saveRoom();
    await this.scheduleNextAlarm();
    this.broadcastState();
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    await this.webSocketClose(ws, 1011);
  }

  async alarm(): Promise<void> {
    this.loadRoom();
    if (!this.room) return;
    const room = this.room;
    const now = Date.now();

    const adv = advanceRoomTimers(room, now, {
      connectedIds: this.getConnectedMemberIds(),
    });
    if (adv.expired) {
      for (const ws of this.ctx.getWebSockets()) {
        try {
          ws.close(1000, "Room expired after 24 hours of inactivity");
        } catch {
          // ignore
        }
      }
      await this.ctx.storage.deleteAll();
      this.room = null;
      return;
    }

    if (adv.justFinished && room.game) {
      this.recordScoreboard(room, room.game);
    }

    // ALWAYS persist whenever timer fields, takeover flags, or game state changed
    // without bumping 24h cleanupAt on background bot/alarm ticks.
    if (adv.dirty) {
      this.saveRoom(false);
    }
    if (adv.broadcast) {
      this.broadcastState();
    }
    await this.scheduleNextAlarm();
  }
}
