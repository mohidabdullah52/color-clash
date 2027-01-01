import { useEffect, useState } from "react";
import type { BotDifficulty, HandSize } from "../shared/engine";
import {
  createRoomApi,
  generateToken,
  getSavedName,
  saveName,
  setRoomToken,
  useRoomConnection,
} from "./api";
import { GameView } from "./components/GameView";
import { HomeView } from "./components/HomeView";
import { LobbyView } from "./components/LobbyView";

function getRoomParam(): { code: string | null; invalid: boolean } {
  try {
    const params = new URLSearchParams(window.location.search);
    const raw = params.get("room");
    if (!raw) return { code: null, invalid: false };
    const code = raw.trim().toUpperCase();
    if (/^[A-Z2-9]{4,10}$/.test(code)) {
      return { code, invalid: false };
    }
    return { code: null, invalid: true };
  } catch {
    return { code: null, invalid: false };
  }
}

function setRoomInUrl(code: string | null) {
  const url = new URL(window.location.href);
  if (code) {
    url.searchParams.set("room", code.toUpperCase());
  } else {
    url.searchParams.delete("room");
  }
  window.history.replaceState({}, "", url.toString());
}

export function App() {
  const initialParam = getRoomParam();
  const [urlRoom, setUrlRoom] = useState<string | null>(initialParam.code);
  const [savedName, setSavedName] = useState<string>(() => getSavedName());
  const [activeRoom, setActiveRoom] = useState<string | null>(() => {
    const n = getSavedName();
    return initialParam.code && n ? initialParam.code : null;
  });
  const [busy, setBusy] = useState(false);
  const [homeError, setHomeError] = useState<string | null>(
    initialParam.invalid ? "That invite link looks invalid. Check the room code or create a new room." : null
  );

  const { state, connected, error, errorSeq, reactions, send, serverOffset } =
    useRoomConnection(activeRoom, activeRoom ? savedName || "Player" : null);

  // Sync browser back/forward button
  useEffect(() => {
    const onPop = () => {
      const p = getRoomParam();
      setUrlRoom(p.code);
      if (!p.code) {
        setActiveRoom(null);
      }
      if (p.invalid) {
        setHomeError("That invite link looks invalid.");
      }
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const enterRoom = (code: string, name: string) => {
    saveName(name);
    setSavedName(name);
    setUrlRoom(code);
    setActiveRoom(code);
    setRoomInUrl(code);
    setHomeError(null);
  };

  const handlePlaySolo = async (opts: {
    name: string;
    botCount: number;
    difficulty: BotDifficulty;
    handSize: HandSize;
  }) => {
    setBusy(true);
    setHomeError(null);
    try {
      const hostToken = generateToken();
      const { code } = await createRoomApi({
        solo: true,
        botCount: opts.botCount,
        botDifficulty: opts.difficulty,
        handSize: opts.handSize,
        hostName: opts.name,
        hostToken,
      });
      setRoomToken(code, hostToken);
      enterRoom(code, opts.name);
    } catch (err) {
      setHomeError(err instanceof Error ? err.message : "Could not start solo game.");
    } finally {
      setBusy(false);
    }
  };

  const handleCreateRoom = async (opts: { name: string; handSize: HandSize }) => {
    setBusy(true);
    setHomeError(null);
    try {
      const { code } = await createRoomApi({ handSize: opts.handSize });
      enterRoom(code, opts.name);
    } catch (err) {
      setHomeError(err instanceof Error ? err.message : "Could not create room.");
    } finally {
      setBusy(false);
    }
  };

  const handleJoinRoom = (opts: { name: string; code: string }) => {
    enterRoom(opts.code.toUpperCase(), opts.name);
  };

  const handleLeave = () => {
    setActiveRoom(null);
    setUrlRoom(null);
    setRoomInUrl(null);
  };

  if (!activeRoom) {
    return (
      <div className="app-shell">
        <HomeView
          initialName={savedName}
          pendingRoomCode={urlRoom}
          busy={busy}
          error={homeError}
          onPlaySolo={handlePlaySolo}
          onCreateRoom={handleCreateRoom}
          onJoinRoom={handleJoinRoom}
        />
      </div>
    );
  }

  if (!state) {
    return (
      <main className="home-wrap">
        <div className="home-panel" style={{ textAlign: "center" }}>
          <h2 className="modal-heading" style={{ fontSize: 26, marginBottom: 4 }}>
            CONNECTING TO {activeRoom}...
          </h2>
          <p style={{ margin: "0 0 8px", color: "rgba(255,255,255,0.85)", fontSize: 14 }}>
            Setting up your seat at the table.
          </p>
          <button
            type="button"
            className="chunky-btn chunky-blue btn-compact"
            onClick={handleLeave}
          >
            CANCEL
          </button>
          {error && <div className="error-pill">{error}</div>}
        </div>
      </main>
    );
  }

  return (
    <div className="app-shell">
      {error && <div className="toast">{error}</div>}
      {state.status === "lobby" || !state.game ? (
        <LobbyView
          room={state}
          connected={connected}
          send={send}
          onLeave={handleLeave}
        />
      ) : (
        <GameView
          room={state}
          connected={connected}
          errorSeq={errorSeq}
          reactions={reactions}
          serverOffset={serverOffset}
          send={send}
          onLeave={handleLeave}
        />
      )}
    </div>
  );
}
