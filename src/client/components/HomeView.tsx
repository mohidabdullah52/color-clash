import { useEffect, useRef, useState } from "react";
import type { BotDifficulty, HandSize } from "../../shared/engine";
import { useFocusTrap } from "../useFocusTrap";
import { Card } from "./Card";

interface HomeViewProps {
  initialName: string;
  pendingRoomCode: string | null;
  busy: boolean;
  error: string | null;
  onPlaySolo: (opts: {
    name: string;
    botCount: number;
    difficulty: BotDifficulty;
    handSize: HandSize;
  }) => void;
  onCreateRoom: (opts: { name: string; handSize: HandSize }) => void;
  onJoinRoom: (opts: { name: string; code: string }) => void;
}

const HERO_CARDS = [
  { id: "h1", color: "red" as const, kind: "number" as const, number: 7, rot: -15, y: 12 },
  { id: "h2", color: "yellow" as const, kind: "draw2" as const, rot: -6, y: 0 },
  { id: "h3", color: "green" as const, kind: "number" as const, number: 0, rot: 4, y: -2 },
  { id: "h4", color: "blue" as const, kind: "number" as const, number: 9, rot: 14, y: 12 },
];

export function HomeView({
  initialName,
  pendingRoomCode,
  busy,
  error,
  onPlaySolo,
  onCreateRoom,
  onJoinRoom,
}: HomeViewProps) {
  const [name, setName] = useState(initialName);
  const [showBots, setShowBots] = useState(false);
  const [showJoin, setShowJoin] = useState(false);
  const [botCount, setBotCount] = useState(3);
  const [difficulty, setDifficulty] = useState<BotDifficulty>("smart");
  const [handSize, setHandSize] = useState<HandSize>(7);
  const [joinCode, setJoinCode] = useState(pendingRoomCode ?? "");
  const [localError, setLocalError] = useState<string | null>(null);
  const botsModalRef = useRef<HTMLDivElement | null>(null);
  useFocusTrap(botsModalRef, showBots);

  useEffect(() => {
    if (!showBots) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setShowBots(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [showBots]);

  const trimmedName = name.trim().slice(0, 16);

  const requireName = (): string | null => {
    if (!trimmedName) {
      setLocalError("Enter your name first!");
      return null;
    }
    setLocalError(null);
    return trimmedName;
  };

  const heroHeader = (
    <div className="home-hero">
      <div className="hero-fan" aria-hidden="true">
        {HERO_CARDS.map((c, idx) => (
          <div
            key={c.id}
            className="hero-fan-card"
            style={{
              transform: `rotate(${c.rot}deg) translateY(${c.y}px)`,
              zIndex: idx + 1,
            }}
          >
            <Card card={c} width={76} />
          </div>
        ))}
      </div>
      <h1 className="hero-logo">
        <span className="hero-logo-top">COLOR</span>
        <span className="hero-logo-bot">CLASH</span>
      </h1>
    </div>
  );

  // Fast invite-link join view
  if (pendingRoomCode) {
    return (
      <main className="home-wrap">
        {heroHeader}
        <form
          className="home-panel"
          onSubmit={(e) => {
            e.preventDefault();
            const n = requireName();
            if (n) onJoinRoom({ name: n, code: pendingRoomCode });
          }}
        >
          <p className="home-invite-note">
            Joining room <span>{pendingRoomCode}</span>
          </p>
          <label className="field-label" htmlFor="invite-name">
            Your name
          </label>
          <input
            id="invite-name"
            className="name-input"
            maxLength={16}
            placeholder="Your name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            autoFocus
          />

          <button
            type="submit"
            className="chunky-btn chunky-green home-action-btn"
            disabled={busy}
          >
            {busy ? "JOINING..." : `JOIN ROOM ${pendingRoomCode}`}
          </button>

          {(localError || error) && (
            <div className="error-pill" role="alert">{localError || error}</div>
          )}
        </form>
      </main>
    );
  }

  return (
    <main className="home-wrap">
      {heroHeader}

      <section className="home-panel">
        <label className="field-label" htmlFor="player-name">
          Your name
        </label>
        <input
          id="player-name"
          className="name-input"
          maxLength={16}
          placeholder="Your name"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />

        <button
          type="button"
          className="chunky-btn chunky-green home-action-btn"
          disabled={busy}
          onClick={() => {
            const n = requireName();
            if (n) onCreateRoom({ name: n, handSize });
          }}
        >
          {busy ? "CREATING..." : "PLAY WITH FRIENDS"}
        </button>

        <button
          type="button"
          className="chunky-btn chunky-gold home-action-btn"
          disabled={busy}
          onClick={() => {
            if (!requireName()) return;
            setShowBots(true);
          }}
        >
          PLAY WITH BOTS
        </button>

        {(localError || error) && (
          <div className="error-pill" role="alert">{localError || error}</div>
        )}
      </section>

      <button
        type="button"
        className="subtle-link"
        onClick={() => setShowJoin((v) => !v)}
      >
        {showJoin ? "Hide room code" : "Have a room code? Join here"}
      </button>

      {showJoin && (
        <form
          className="home-join-bar"
          onSubmit={(e) => {
            e.preventDefault();
            const n = requireName();
            const code = joinCode.trim().toUpperCase();
            if (!n) return;
            if (!/^[A-Z2-9]{4,10}$/.test(code)) {
              setLocalError("Enter a valid room code.");
              return;
            }
            setLocalError(null);
            onJoinRoom({ name: n, code });
          }}
        >
          <input
            className="code-input"
            placeholder="CODE"
            maxLength={10}
            value={joinCode}
            onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
          />
          <button
            type="submit"
            className="chunky-btn chunky-blue btn-compact"
            disabled={busy}
          >
            JOIN
          </button>
        </form>
      )}

      {/* Solo bot setup modal */}
      {showBots && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Play with bots"
          onClick={() => setShowBots(false)}
        >
          <div
            ref={botsModalRef}
            className="glass-modal"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 className="modal-heading">PLAY WITH BOTS</h2>

            <div className="setting-block">
              <span className="field-label">Bots ({botCount})</span>
              <div className="pill-row">
                {[1, 2, 3, 4, 5, 6].map((n) => (
                  <button
                    key={n}
                    type="button"
                    className={`chunky-pill ${botCount === n ? "gold" : "blue"}`}
                    onClick={() => setBotCount(n)}
                  >
                    {n}
                  </button>
                ))}
              </div>
            </div>

            <div className="setting-block">
              <span className="field-label">Difficulty</span>
              <div className="pill-row">
                <button
                  type="button"
                  className={`chunky-pill ${difficulty === "easy" ? "gold" : "blue"}`}
                  onClick={() => setDifficulty("easy")}
                >
                  EASY
                </button>
                <button
                  type="button"
                  className={`chunky-pill ${difficulty === "smart" ? "gold" : "blue"}`}
                  onClick={() => setDifficulty("smart")}
                >
                  SMART
                </button>
              </div>
            </div>

            <div className="setting-block">
              <span className="field-label">Cards each</span>
              <div className="pill-row">
                {([6, 7, 8] as const).map((sz) => (
                  <button
                    key={sz}
                    type="button"
                    className={`chunky-pill ${handSize === sz ? "gold" : "blue"}`}
                    onClick={() => setHandSize(sz)}
                  >
                    {sz}
                  </button>
                ))}
              </div>
            </div>

            <button
              type="button"
              className="chunky-btn chunky-green home-action-btn"
              style={{ marginTop: 18 }}
              disabled={busy}
              onClick={() => {
                const n = requireName();
                if (n) onPlaySolo({ name: n, botCount, difficulty, handSize });
              }}
            >
              {busy ? "STARTING..." : "START GAME"}
            </button>
          </div>
        </div>
      )}
    </main>
  );
}
