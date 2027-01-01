import { useState } from "react";
import type { ClientMessage, RoomStateView } from "../../shared/protocol";
import { isMuted, setMuted } from "../audio";

interface LobbyViewProps {
  room: RoomStateView;
  connected: boolean;
  send: (msg: ClientMessage) => void;
  onLeave: () => void;
}

const AVATAR_COLORS = ["#ef2e41", "#1677e8", "#11a849", "#f7b713", "#8b5cf6", "#ec4899", "#06b6d4"];

function SoundIcon({ muted }: { muted: boolean }) {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M11 5L6 9H3v6h3l5 4V5z" fill="currentColor" stroke="none" />
      {muted ? (
        <path d="M16 9l5 6M21 9l-5 6" />
      ) : (
        <>
          <path d="M15.5 8.5a5 5 0 010 7" />
          <path d="M18.5 6a8.5 8.5 0 010 12" />
        </>
      )}
    </svg>
  );
}

export function LobbyView({ room, connected, send, onLeave }: LobbyViewProps) {
  const [copied, setCopied] = useState(false);
  const [muted, setMutedState] = useState(() => isMuted());
  const isHost = room.you.isHost;
  const inviteUrl = `${window.location.origin}/?room=${room.code}`;
  const emptySeats = Math.max(0, 7 - room.seats.length);
  const totalParticipants = room.seats.length + room.spectators.length;
  const canStart = totalParticipants >= 2;
  const hasBots = room.seats.some((s) => s.isBot);

  const copyInvite = async () => {
    try {
      await navigator.clipboard.writeText(inviteUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      window.prompt("Copy this invite link:", inviteUrl);
    }
  };

  const toggleMute = () => {
    const next = !muted;
    setMuted(next);
    setMutedState(next);
  };

  return (
    <main className="lobby-screen">
      {/* Top chrome bar matching refs/02-lobby.png */}
      <header className="top-chrome">
        <div className="top-chrome-left">
          <div className="hud-pill">Room {room.code}</div>
          {!connected && <div className="hud-pill hud-warn">Reconnecting...</div>}
        </div>
        <div className="top-chrome-right">
          <button
            type="button"
            className="icon-circle"
            onClick={toggleMute}
            aria-label={muted ? "Unmute sound" : "Mute sound"}
          >
            <SoundIcon muted={muted} />
          </button>
          <button
            type="button"
            className="icon-circle"
            onClick={onLeave}
            aria-label="Leave room"
          >
            ×
          </button>
        </div>
      </header>

      <div className="lobby-content">
        <h1 className="lobby-title">GAME ROOM</h1>

        <button
          type="button"
          className="chunky-btn chunky-blue lobby-copy-btn"
          onClick={copyInvite}
        >
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M10 13a5 5 0 007.54.54l3-3a5 5 0 00-7.07-7.07l-1.72 1.71" />
            <path d="M14 11a5 5 0 00-7.54-.54l-3 3a5 5 0 007.07 7.07l1.71-1.71" />
          </svg>
          <span>{copied ? "LINK COPIED!" : "COPY INVITE LINK"}</span>
        </button>

        <div className="lobby-seats">
          {room.seats.map((seat, idx) => (
            <div key={seat.id} className="lobby-seat-row">
              <div
                className="lobby-avatar"
                style={{ backgroundColor: AVATAR_COLORS[idx % AVATAR_COLORS.length] }}
              >
                {seat.name.charAt(0).toUpperCase()}
              </div>
              <span className="lobby-seat-name">
                {seat.name}
                {seat.isHost ? " (host)" : ""}
                {seat.isBot && !seat.name.toLowerCase().includes("bot") ? " bot" : ""}
              </span>
              {!seat.connected && !seat.isBot && (
                <span className="seat-status-off">Offline</span>
              )}
              {isHost && seat.isBot && (
                <button
                  type="button"
                  className="seat-remove-btn"
                  aria-label={`Remove bot ${seat.name}`}
                  onClick={() => send({ type: "remove_bot", botId: seat.id })}
                >
                  ×
                </button>
              )}
            </div>
          ))}

          {Array.from({ length: emptySeats }, (_, i) =>
            isHost ? (
              <button
                key={`empty-${i}`}
                type="button"
                className="lobby-seat-row empty"
                onClick={() => send({ type: "add_bot" })}
              >
                + Add bot
              </button>
            ) : (
              <div key={`empty-${i}`} className="lobby-seat-row empty readonly">
                Open seat
              </div>
            )
          )}
        </div>

        <div className="lobby-settings-row">
          <span className="lobby-settings-label">Cards each</span>
          <div className="lobby-cards-pills">
            {([6, 7, 8] as const).map((sz) => (
              <button
                key={sz}
                type="button"
                disabled={!isHost}
                className={`chunky-pill ${room.settings.handSize === sz ? "gold" : "blue"}`}
                onClick={() => send({ type: "update_settings", handSize: sz })}
              >
                {sz}
              </button>
            ))}
          </div>
        </div>

        {hasBots && (
          <div className="lobby-settings-row" style={{ marginTop: 4 }}>
            <span className="lobby-settings-label">Bot skill</span>
            <div className="lobby-cards-pills">
              <button
                type="button"
                disabled={!isHost}
                className={`chunky-pill ${room.settings.botDifficulty === "easy" ? "gold" : "blue"}`}
                onClick={() => send({ type: "update_settings", botDifficulty: "easy" })}
              >
                EASY
              </button>
              <button
                type="button"
                disabled={!isHost}
                className={`chunky-pill ${room.settings.botDifficulty === "smart" ? "gold" : "blue"}`}
                onClick={() => send({ type: "update_settings", botDifficulty: "smart" })}
              >
                SMART
              </button>
            </div>
          </div>
        )}

        <div className="lobby-footer">
          {isHost ? (
            <button
              type="button"
              className="chunky-btn chunky-green lobby-start-btn"
              disabled={!canStart}
              onClick={() => send({ type: "start_game" })}
            >
              {canStart ? "START GAME" : "WAITING FOR PLAYERS..."}
            </button>
          ) : (
            <div className="lobby-waiting-note">
              Waiting for{" "}
              <strong>
                {room.seats.find((s) => s.id === room.hostId)?.name ?? "the host"}
              </strong>{" "}
              to start...
            </div>
          )}
        </div>
      </div>
    </main>
  );
}
