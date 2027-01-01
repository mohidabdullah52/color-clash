import type {
  BotDifficulty,
  Card,
  CardColor,
  GameEvent,
  GamePhase,
  HandSize,
} from "./engine";

export interface ScoreEntry {
  name: string;
  wins: number;
  losses: number;
  isBot: boolean;
}

export interface RoomSeatView {
  id: string;
  name: string;
  isBot: boolean;
  connected: boolean;
  botTakeover: boolean; // disconnected >15s, bot playing temporarily
  isHost: boolean;
  cardCount: number;
  finished: boolean;
  finishPlace: number | null; // 1, 2, 3...
  isLoser: boolean;
  unoCalled: boolean;
  unoVulnerable: boolean;
}

export interface SpectatorView {
  id: string;
  name: string;
  connected: boolean;
}

export interface ClientGameView {
  phase: GamePhase;
  handSize: HandSize;
  seatOrder: string[];
  currentPlayerId: string;
  direction: 1 | -1;
  topCard: Card;
  currentColor: CardColor;
  drawPileCount: number;
  pendingDraw: number;
  pendingDrawType: "draw2" | "wild4" | null;
  hasDrawnThisTurn: boolean;
  bonusCardId: string | null;
  awaitingColorChoice: boolean;
  unoVulnerablePlayerId: string | null;
  finishOrder: string[];
  loserId: string | null;
  turnNumber: number;
  turnDeadline: number | null; // epoch ms for 30s turn timer
  autoEndPending: boolean;
  myHand: Card[];
  playableCardIds: string[];
  lastEvents: GameEvent[];
  eventSeq: number;
}

export interface RoomStateView {
  code: string;
  status: "lobby" | "playing" | "finished";
  isSolo: boolean;
  hostId: string | null;
  settings: {
    handSize: HandSize;
    botDifficulty: BotDifficulty;
  };
  seats: RoomSeatView[];
  spectators: SpectatorView[];
  scoreboard: Record<string, ScoreEntry>;
  game: ClientGameView | null;
  you: {
    id: string;
    name: string;
    isHost: boolean;
    isSpectator: boolean;
  };
  serverTime: number;
}

export interface ReactionMessage {
  type: "reaction";
  playerId: string;
  playerName: string;
  emoji: string;
  id: string;
}

export const ALLOWED_EMOJIS = ["🔥", "😂", "😱", "💀", "👏", "😤", "🎉", "👀"] as const;

export type ClientMessage =
  | { type: "join"; token: string; name: string }
  | { type: "update_settings"; handSize?: HandSize; botDifficulty?: BotDifficulty }
  | { type: "add_bot" }
  | { type: "remove_bot"; botId: string }
  | { type: "start_game" }
  | { type: "rematch" }
  | { type: "return_to_lobby" }
  | { type: "play_card"; cardId: string; chosenColor?: CardColor }
  | { type: "choose_color"; color: CardColor }
  | { type: "draw_card" }
  | { type: "take_penalty" }
  | { type: "pass_turn" }
  | { type: "call_uno" }
  | { type: "catch_uno" }
  | { type: "reaction"; emoji: string }
  | { type: "ping" };

export type ServerMessage =
  | { type: "state"; state: RoomStateView }
  | { type: "error"; message: string }
  | ReactionMessage
  | { type: "pong"; serverTime: number };
