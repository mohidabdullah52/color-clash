import { useCallback, useEffect, useRef, useState } from "react";
import type { BotDifficulty, HandSize } from "../shared/engine";
import type {
  ClientMessage,
  ReactionMessage,
  RoomStateView,
  ServerMessage,
} from "../shared/protocol";

const NAME_KEY = "color_clash_name";
const TOKEN_PREFIX = "color_clash_token_";
const HEARTBEAT_INTERVAL_MS = 45_000;
const HEARTBEAT_TIMEOUT_MS = 8_000;
const MAX_RECONNECT_ATTEMPTS = 12;

export function getSavedName(): string {
  try {
    return window.localStorage.getItem(NAME_KEY) ?? "";
  } catch {
    return "";
  }
}

export function saveName(name: string) {
  try {
    window.localStorage.setItem(NAME_KEY, name.slice(0, 16));
  } catch {
    // ignore
  }
}

export function getRoomToken(roomCode: string): string {
  const key = TOKEN_PREFIX + roomCode.toUpperCase();
  try {
    let token = window.localStorage.getItem(key);
    if (!token) {
      token = generateToken();
      window.localStorage.setItem(key, token);
    }
    return token;
  } catch {
    return generateToken();
  }
}

export function setRoomToken(roomCode: string, token: string) {
  try {
    window.localStorage.setItem(TOKEN_PREFIX + roomCode.toUpperCase(), token);
  } catch {
    // ignore
  }
}

export function generateToken(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function createRoomApi(options?: {
  solo?: boolean;
  botCount?: number;
  botDifficulty?: BotDifficulty;
  handSize?: HandSize;
  hostName?: string;
  hostToken?: string;
}): Promise<{ code: string }> {
  const res = await fetch("/api/rooms", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(options ?? {}),
  });
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(data.error || "Could not create room.");
  }
  return (await res.json()) as { code: string };
}

export function useRoomConnection(
  roomCode: string | null,
  playerName: string | null
) {
  const [state, setState] = useState<RoomStateView | null>(null);
  const [connected, setConnected] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorSeq, setErrorSeq] = useState(0);
  const [reactions, setReactions] = useState<ReactionMessage[]>([]);
  const [serverOffset, setServerOffset] = useState(0);

  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const heartbeatIntervalRef = useRef<number | null>(null);
  const pongTimeoutRef = useRef<number | null>(null);
  const closedByUserRef = useRef(false);
  const attemptRef = useRef(0);
  const lastTurnRef = useRef<number | null>(null);

  const send = useCallback((msg: ClientMessage) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(msg));
    }
  }, []);

  useEffect(() => {
    if (!roomCode || !playerName) {
      setState(null);
      setConnected(false);
      return;
    }

    closedByUserRef.current = false;
    const token = getRoomToken(roomCode);

    const clearHeartbeat = () => {
      if (heartbeatIntervalRef.current !== null) {
        window.clearInterval(heartbeatIntervalRef.current);
        heartbeatIntervalRef.current = null;
      }
      if (pongTimeoutRef.current !== null) {
        window.clearTimeout(pongTimeoutRef.current);
        pongTimeoutRef.current = null;
      }
    };

    const clearReconnectTimer = () => {
      if (reconnectTimerRef.current !== null) {
        window.clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
    };

    const sendHeartbeat = (ws: WebSocket) => {
      if (ws.readyState !== WebSocket.OPEN) return;
      try {
        ws.send(JSON.stringify({ type: "ping" } satisfies ClientMessage));
      } catch {
        ws.close();
        return;
      }
      if (pongTimeoutRef.current !== null) {
        window.clearTimeout(pongTimeoutRef.current);
      }
      pongTimeoutRef.current = window.setTimeout(() => {
        if (wsRef.current === ws) {
          ws.close();
        }
      }, HEARTBEAT_TIMEOUT_MS);
    };

    const connect = () => {
      if (closedByUserRef.current) return;
      clearReconnectTimer();
      clearHeartbeat();

      const existing = wsRef.current;
      if (
        existing &&
        (existing.readyState === WebSocket.CONNECTING ||
          existing.readyState === WebSocket.OPEN)
      ) {
        return;
      }

      const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
      const wsUrl = `${protocol}//${window.location.host}/api/rooms/${encodeURIComponent(
        roomCode.toUpperCase()
      )}/ws`;

      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.onopen = () => {
        if (wsRef.current !== ws || closedByUserRef.current) {
          ws.close();
          return;
        }
        attemptRef.current = 0;
        setError(null);
        ws.send(
          JSON.stringify({
            type: "join",
            token,
            name: playerName,
          } satisfies ClientMessage)
        );
        heartbeatIntervalRef.current = window.setInterval(() => {
          if (wsRef.current === ws) sendHeartbeat(ws);
        }, HEARTBEAT_INTERVAL_MS);
      };

      ws.onmessage = (event) => {
        if (wsRef.current !== ws) return;
        let msg: ServerMessage;
        try {
          msg = JSON.parse(String(event.data)) as ServerMessage;
        } catch {
          return;
        }
        if (pongTimeoutRef.current !== null) {
          window.clearTimeout(pongTimeoutRef.current);
          pongTimeoutRef.current = null;
        }
        if (msg.type === "state") {
          setConnected(true);
          setState(msg.state);
          setServerOffset(msg.state.serverTime - Date.now());
          const nextTurn = msg.state.game?.turnNumber ?? null;
          if (lastTurnRef.current !== null && nextTurn !== lastTurnRef.current) {
            setError(null);
          }
          lastTurnRef.current = nextTurn;
        } else if (msg.type === "error") {
          setError(msg.message);
          setErrorSeq((n) => n + 1);
          window.setTimeout(() => {
            setError((prev) => (prev === msg.message ? null : prev));
          }, 3200);
        } else if (msg.type === "reaction") {
          setReactions((prev) => [...prev.slice(-8), msg]);
          window.setTimeout(() => {
            setReactions((prev) => prev.filter((r) => r.id !== msg.id));
          }, 2200);
        } else if (msg.type === "pong") {
          setConnected(true);
          setServerOffset(msg.serverTime - Date.now());
        }
      };

      ws.onclose = (ev) => {
        clearHeartbeat();
        if (wsRef.current === ws) {
          wsRef.current = null;
        } else {
          return;
        }
        setConnected(false);
        if (ev.code === 4004) {
          setError("Room not found or expired.");
          return;
        }
        if (!closedByUserRef.current) {
          if (attemptRef.current >= MAX_RECONNECT_ATTEMPTS) {
            setError("Connection lost — refresh to reconnect.");
            return;
          }
          const delay = Math.min(30_000, 500 * Math.pow(1.8, attemptRef.current++));
          reconnectTimerRef.current = window.setTimeout(connect, delay);
        }
      };

      ws.onerror = () => {
        // onclose handles reconnect
      };
    };

    const ensureAlive = () => {
      if (closedByUserRef.current) return;
      const ws = wsRef.current;
      if (!ws || ws.readyState === WebSocket.CLOSED || ws.readyState === WebSocket.CLOSING) {
        attemptRef.current = 0;
        connect();
      } else if (ws.readyState === WebSocket.OPEN) {
        sendHeartbeat(ws);
      }
    };

    const onVisibility = () => {
      if (document.visibilityState === "visible") ensureAlive();
    };
    const onOnline = () => ensureAlive();

    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("online", onOnline);

    connect();

    return () => {
      closedByUserRef.current = true;
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("online", onOnline);
      clearReconnectTimer();
      clearHeartbeat();
      if (wsRef.current) {
        const old = wsRef.current;
        wsRef.current = null;
        old.close(1000, "Leaving room");
      }
    };
  }, [roomCode, playerName]);

  return { state, connected, error, errorSeq, reactions, send, serverOffset };
}
