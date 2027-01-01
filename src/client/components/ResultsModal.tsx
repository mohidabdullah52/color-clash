import type { RoomStateView } from "../../shared/protocol";

interface ResultsModalProps {
  room: RoomStateView;
  onRematch: () => void;
  onLobby: () => void;
  onLeave: () => void;
}

const ORDINALS = ["1st", "2nd", "3rd", "4th", "5th", "6th", "7th"];
const CONFETTI_COLORS = ["#f7b713", "#ef2e41", "#11a849", "#1677e8", "#ff6b81", "#ffffff"];

function formatMemberName(name: string, isBot: boolean): string {
  return isBot && !name.toLowerCase().includes("bot") ? `${name} bot` : name;
}

function TrophySvg() {
  return (
    <svg viewBox="0 0 120 110" width="110" height="100" aria-hidden="true" className="results-trophy">
      <defs>
        <linearGradient id="cupGold" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#ffe77a" />
          <stop offset="55%" stopColor="#f7b713" />
          <stop offset="100%" stopColor="#c97d00" />
        </linearGradient>
      </defs>
      {/* Handles */}
      <path d="M26 24 C8 24 8 56 32 58" fill="none" stroke="url(#cupGold)" strokeWidth="9" strokeLinecap="round" />
      <path d="M94 24 C112 24 112 56 88 58" fill="none" stroke="url(#cupGold)" strokeWidth="9" strokeLinecap="round" />
      {/* Cup body */}
      <path d="M26 14 H94 L87 56 C84 74 72 80 60 80 C48 80 36 74 33 56 Z" fill="url(#cupGold)" stroke="#fff0a8" strokeWidth="2.5" />
      {/* Highlight */}
      <path d="M38 22 L43 56" stroke="rgba(255,255,255,0.55)" strokeWidth="6" strokeLinecap="round" />
      {/* Stem & base */}
      <rect x="52" y="78" width="16" height="14" rx="2" fill="#d99100" />
      <rect x="38" y="90" width="44" height="10" rx="4" fill="#a86a00" />
      <rect x="33" y="98" width="54" height="8" rx="3" fill="#6b441f" />
    </svg>
  );
}

export function ResultsModal({ room, onRematch, onLobby, onLeave }: ResultsModalProps) {
  const game = room.game;
  if (!game || game.phase !== "finished") return null;

  const nameOf = (id: string) => {
    const s = room.seats.find((seat) => seat.id === id);
    if (s) return formatMemberName(s.name, s.isBot);
    const sc = room.scoreboard[id];
    if (sc) return formatMemberName(sc.name, sc.isBot);
    return "Player";
  };

  const hostName = room.hostId ? nameOf(room.hostId) : "the host";
  const winnerId = game.finishOrder[0];
  const winnerName = winnerId ? nameOf(winnerId) : "Player";
  const scores = Object.entries(room.scoreboard).sort(
    ([, a], [, b]) => b.wins - a.wins || a.losses - b.losses
  );
  const compact = room.seats.length >= 5;

  return (
    <div className="results-screen" role="dialog" aria-modal="true" aria-label="Game Results">
      {/* Continuous falling confetti */}
      <div className="confetti-layer" aria-hidden="true">
        {Array.from({ length: 34 }, (_, i) => (
          <span
            key={i}
            className="confetti-piece"
            style={{
              left: `${(i * 2.95) % 100}%`,
              background: CONFETTI_COLORS[i % CONFETTI_COLORS.length],
              animationDelay: `${(i % 9) * 140}ms`,
              animationDuration: `${2.2 + (i % 5) * 0.35}s`,
              transform: `rotate(${(i * 37) % 180}deg)`,
            }}
          />
        ))}
      </div>

      <div className={`results-inner ${compact ? "is-compact" : ""}`}>
        <TrophySvg />
        <h1 className="results-title">{winnerName.toUpperCase()} WINS!</h1>

        <div className="results-ranks">
          {game.finishOrder.map((id, idx) => {
            const badgeClass =
              idx === 0 ? "first" : idx === 1 ? "second" : idx === 2 ? "third" : "other";
            return (
              <div key={id} className="results-rank-row">
                <span className={`rank-pill ${badgeClass}`}>
                  {ORDINALS[idx] ?? `${idx + 1}th`}
                </span>
                <span className="rank-name" title={nameOf(id)}>
                  {nameOf(id)}
                  {id === room.you.id ? " (you)" : ""}
                </span>
              </div>
            );
          })}
          {game.loserId && (
            <div className="results-rank-row">
              <span className="rank-pill loser">LOSER</span>
              <span className="rank-name" title={nameOf(game.loserId)}>
                {nameOf(game.loserId)}
                {game.loserId === room.you.id ? " (you)" : ""}
              </span>
            </div>
          )}
        </div>

        <div className="results-actions">
          {room.you.isHost ? (
            <>
              <button
                type="button"
                className="chunky-btn chunky-green results-main-btn"
                onClick={onRematch}
              >
                REMATCH
              </button>
              <button
                type="button"
                className="chunky-btn chunky-blue results-sub-btn"
                onClick={onLobby}
              >
                LOBBY
              </button>
            </>
          ) : (
            <>
              <div className="lobby-waiting-note" style={{ marginBottom: 0 }}>
                Waiting for <strong>{hostName}</strong> to start rematch...
              </div>
              <button
                type="button"
                className="chunky-btn chunky-blue results-sub-btn"
                onClick={onLeave}
              >
                LEAVE ROOM
              </button>
            </>
          )}
        </div>

        {scores.length > 0 && (
          <div className="results-scoreboard">
            {scores.slice(0, 7).map(([id, entry]) => (
              <div key={id} className="mini-score-chip">
                <span>{formatMemberName(entry.name, entry.isBot)}</span>
                <strong>{entry.wins}W · {entry.losses}L</strong>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
