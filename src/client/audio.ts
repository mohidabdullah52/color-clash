// Lightweight synthesized sound effects via Web Audio API (no external assets needed).

const MUTE_KEY = "color_clash_muted";

let audioCtx: AudioContext | null = null;
let muted =
  typeof window !== "undefined" &&
  window.localStorage.getItem(MUTE_KEY) === "1";

function getCtx(): AudioContext | null {
  if (muted || typeof window === "undefined") return null;
  if (!audioCtx) {
    const Ctor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext })
        .webkitAudioContext;
    if (!Ctor) return null;
    audioCtx = new Ctor();
  }
  if (audioCtx.state === "suspended") {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

export function isMuted(): boolean {
  return muted;
}

export function setMuted(value: boolean) {
  muted = value;
  try {
    window.localStorage.setItem(MUTE_KEY, value ? "1" : "0");
  } catch {
    // ignore storage errors
  }
}

function tone(
  freq: number,
  duration: number,
  type: OscillatorType = "triangle",
  gainPeak = 0.09,
  delay = 0,
  endFreq?: number
) {
  const ctx = getCtx();
  if (!ctx) return;
  const now = ctx.currentTime + delay;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, now);
  if (endFreq !== undefined) {
    osc.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq), now + duration);
  }
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.linearRampToValueAtTime(gainPeak, now + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + duration + 0.02);
}

let lastTickMs = 0;

function noiseBurst(duration: number, filterFreq: number, gainPeak: number, delay = 0) {
  const ctx = getCtx();
  if (!ctx) return;
  const sampleCount = Math.max(128, Math.floor(ctx.sampleRate * duration));
  const buffer = ctx.createBuffer(1, sampleCount, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < sampleCount; i++) {
    data[i] = (Math.random() * 2 - 1) * (1 - i / sampleCount);
  }
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  const filter = ctx.createBiquadFilter();
  filter.type = "bandpass";
  filter.frequency.value = filterFreq;
  filter.Q.value = 1.6;
  const gain = ctx.createGain();
  const now = ctx.currentTime + delay;
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.linearRampToValueAtTime(gainPeak, now + 0.006);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
  src.connect(filter);
  filter.connect(gain);
  gain.connect(ctx.destination);
  src.start(now);
  src.stop(now + duration + 0.02);
}

export const sfx = {
  playCard() {
    tone(320, 0.09, "triangle", 0.08, 0, 520);
  },
  cardLand(heavy = false) {
    noiseBurst(heavy ? 0.09 : 0.055, heavy ? 520 : 1200, heavy ? 0.14 : 0.08);
    tone(heavy ? 115 : 190, heavy ? 0.14 : 0.06, "triangle", heavy ? 0.11 : 0.05, 0, heavy ? 62 : 110);
  },
  cardFlip() {
    noiseBurst(0.065, 2200, 0.045);
  },
  dealTick(index = 0) {
    const now = typeof performance !== "undefined" ? performance.now() : Date.now();
    if (now - lastTickMs < 55) return;
    lastTickMs = now;
    noiseBurst(0.036, index % 2 === 0 ? 1800 : 1450, 0.05);
  },
  reshuffle() {
    for (let i = 0; i < 5; i++) {
      noiseBurst(0.045, 1300 + i * 240, 0.055, i * 0.065);
    }
  },
  invalidTap() {
    tone(155, 0.085, "triangle", 0.07, 0, 105);
  },
  colorBurst() {
    tone(520, 0.12, "sine", 0.06, 0, 780);
    tone(780, 0.18, "triangle", 0.05, 0.05, 1040);
  },
  drawCard() {
    tone(480, 0.08, "sine", 0.06, 0, 260);
  },
  stack() {
    tone(420, 0.08, "sawtooth", 0.06, 0, 620);
    tone(620, 0.12, "triangle", 0.07, 0.06, 860);
  },
  penalty() {
    tone(260, 0.14, "sawtooth", 0.06, 0, 140);
    tone(180, 0.18, "triangle", 0.07, 0.08, 110);
  },
  uno() {
    tone(523, 0.09, "triangle", 0.1, 0);
    tone(659, 0.09, "triangle", 0.1, 0.07);
    tone(784, 0.18, "triangle", 0.11, 0.14);
  },
  catchUno() {
    tone(680, 0.08, "square", 0.06, 0, 420);
    tone(390, 0.14, "square", 0.06, 0.07, 250);
  },
  myTurn() {
    tone(440, 0.08, "sine", 0.05, 0);
    tone(587, 0.12, "sine", 0.06, 0.07);
  },
  win() {
    const notes = [523, 659, 784, 1046];
    notes.forEach((n, i) => {
      tone(n, 0.22, "triangle", 0.09, i * 0.08);
    });
  },
  skip() {
    tone(360, 0.07, "square", 0.04, 0, 220);
  },
  reverse() {
    tone(300, 0.08, "sine", 0.06, 0, 560);
    tone(560, 0.08, "sine", 0.06, 0.07, 300);
  },
  reaction() {
    tone(660, 0.06, "sine", 0.04, 0, 880);
  },
};
