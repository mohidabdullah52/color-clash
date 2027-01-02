// Shared motion tokens, speed preference, Bezier arc sampling, and abortable timeline beats.

export type MotionSpeed = "relaxed" | "snappy";

const SPEED_KEY = "color_clash_motion_speed";

const SPEED_MULTIPLIERS: Record<MotionSpeed, number> = {
  relaxed: 1.0,
  snappy: 0.68,
};

let currentSpeed: MotionSpeed = (() => {
  if (typeof window === "undefined") return "relaxed";
  try {
    return window.localStorage.getItem(SPEED_KEY) === "snappy" ? "snappy" : "relaxed";
  } catch {
    return "relaxed";
  }
})();

export function getMotionSpeed(): MotionSpeed {
  return currentSpeed;
}

export function setMotionSpeed(speed: MotionSpeed) {
  currentSpeed = speed;
  try {
    window.localStorage.setItem(SPEED_KEY, speed);
  } catch {
    // ignore storage failures
  }
}

/** Multiply a base duration (ms) by the user's selected speed preset. */
export function dur(baseMs: number): number {
  return Math.max(40, Math.round(baseMs * SPEED_MULTIPLIERS[currentSpeed]));
}

/** Canonical durations (at 1.0x Relaxed pace). */
export const MOTION = {
  dealRiffle: 220,
  dealCardFly: 380,
  dealCardFlip: 320,
  dealOpenFly: 480,
  dealOpenLand: 240,

  playMine: 540,
  playOpponent: 560,
  landBounce: 240,

  drawMine: 520,
  drawOpponent: 460,
  slotOpen: 280,

  penaltyCardFly: 340,
  penaltyBonusPause: 180,
  penaltyBonusFly: 380,

  reverseSpin: 580,
  skipStamp: 680,
  wildBurst: 560,
  reshuffleSweep: 520,
  popupUno: 1050,
  popupCatch: 1150,
  popupWin: 1200,
  tableShake: 420,
  invalidShake: 280,
  badgePop: 300,
  reducedFade: 180,
} as const;

/** Shared easing curves. */
export const EASE = {
  outSoft: "cubic-bezier(0.22, 1, 0.36, 1)",
  arc: "cubic-bezier(0.24, 0.84, 0.28, 1)",
  springLand: "cubic-bezier(0.2, 1.25, 0.32, 1)",
  flip: "cubic-bezier(0.4, 0.0, 0.2, 1)",
  linear: "linear",
} as const;

export interface Point {
  x: number;
  y: number;
}

export interface ArcKeyframeOptions {
  from: Point;
  to: Point;
  /** Perpendicular curve offset (negative arches upward on screen). */
  arcLift?: number;
  /** Sideways sway for organic variety. */
  arcSway?: number;
  rotStart?: number;
  rotEnd?: number;
  scaleStart?: number;
  scalePeak?: number;
  scaleEnd?: number;
  opacityStart?: number;
  opacityEnd?: number;
  /** Number of segments (steps + 1 keyframes). */
  steps?: number;
}

/** Format a GPU-composited transform centered on (x, y). */
export function centerTransform(x: number, y: number, extra = ""): string {
  return `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) translate(-50%, -50%) ${extra}`.trim();
}

/** Sample a smooth quadratic Bezier flight curve into WAAPI keyframes (transform + opacity only). */
export function sampleArcKeyframes(opts: ArcKeyframeOptions): Keyframe[] {
  const {
    from,
    to,
    arcLift = -42,
    arcSway = 0,
    rotStart = 0,
    rotEnd = 0,
    scaleStart = 0.88,
    scalePeak = 1.08,
    scaleEnd = 1,
    opacityStart = 1,
    opacityEnd = 1,
    steps = 6,
  } = opts;

  const ctrlX = (from.x + to.x) / 2 + arcSway;
  const ctrlY = (from.y + to.y) / 2 + arcLift;
  const frames: Keyframe[] = [];

  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const inv = 1 - t;
    const x = inv * inv * from.x + 2 * inv * t * ctrlX + t * t * to.x;
    const y = inv * inv * from.y + 2 * inv * t * ctrlY + t * t * to.y;
    const rot = rotStart + (rotEnd - rotStart) * t;
    // Smooth bell elevation curve peaking mid-flight
    const peakAmt = Math.sin(t * Math.PI);
    const linearScale = scaleStart + (scaleEnd - scaleStart) * t;
    const scale = linearScale + (scalePeak - linearScale) * peakAmt * 0.65;
    const opacity =
      i === 0 ? opacityStart : i === steps ? opacityEnd : 1;

    frames.push({
      offset: t,
      opacity,
      transform: centerTransform(x, y, `rotate(${rot.toFixed(1)}deg) scale(${scale.toFixed(3)})`),
    });
  }

  return frames;
}

/** Abortable timeline wait; resolves immediately (false) if signal aborts so zero timers leak. */
export function beat(ms: number, signal?: AbortSignal): Promise<boolean> {
  if (signal?.aborted) return Promise.resolve(false);
  if (ms <= 0) return Promise.resolve(true);
  return new Promise((resolve) => {
    const onAbort = () => {
      window.clearTimeout(tid);
      resolve(false);
    };
    const tid = window.setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve(true);
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/** Stable deterministic tilt (-6° to +6°) from a card ID so discard under-cards look organic and never jitter. */
export function cardTilt(cardId: string): number {
  let h = 2166136261;
  for (let i = 0; i < cardId.length; i++) {
    h ^= cardId.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const norm = ((h >>> 0) % 13) - 6; // -6 .. +6
  return norm === 0 ? 2 : norm;
}
