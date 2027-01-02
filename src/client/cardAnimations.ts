// Event-driven Web Animations API choreography engine.
// Uses shared motion tokens, AbortSignal timelines, quadratic Bezier arcs,
// and true 3D perspective card flips (transform & opacity only).

import type { Card as CardModel, CardColor } from "../shared/engine";
import { sfx } from "./audio";
import {
  beat,
  dur,
  EASE,
  MOTION,
  sampleArcKeyframes,
  type Point,
} from "./motion";

export type { Point };

export const COLOR_HEX: Record<CardColor, string> = {
  red: "#ef2e41",
  yellow: "#f7b713",
  green: "#11a849",
  blue: "#1677e8",
};

export interface AnimHandles {
  overlay: HTMLElement;
  active: Set<Animation>;
}

export function getRectCenter(el: Element | null | undefined): Point | null {
  if (!el) return null;
  const r = el.getBoundingClientRect();
  if (r.width === 0 && r.height === 0) return null;
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
}

/** Extract rotation in degrees from an element's inline/computed transform matrix. */
export function getElementAngle(el: Element | null | undefined): number {
  if (!el || typeof window === "undefined") return 0;
  const tf = window.getComputedStyle(el).transform;
  if (!tf || tf === "none") return 0;
  const m = tf.match(/matrix\(([^)]+)\)/);
  if (!m) return 0;
  const parts = m[1].split(",").map(Number);
  if (parts.length < 2 || Number.isNaN(parts[0]) || Number.isNaN(parts[1])) return 0;
  return (Math.atan2(parts[1], parts[0]) * 180) / Math.PI;
}

export function isReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches)
  );
}

function runAnim(
  el: HTMLElement,
  keyframes: Keyframe[],
  options: KeyframeAnimationOptions,
  activeSet: Set<Animation>,
  signal?: AbortSignal
): Promise<void> {
  if (signal?.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const anim = el.animate(keyframes, options);
    activeSet.add(anim);
    const cleanup = () => {
      activeSet.delete(anim);
      signal?.removeEventListener("abort", onAbort);
      resolve();
    };
    const onAbort = () => {
      try {
        anim.cancel();
      } catch {
        // ignore
      }
      cleanup();
    };
    anim.onfinish = cleanup;
    anim.oncancel = cleanup;
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export function cancelAllAnims(handles: AnimHandles) {
  for (const a of Array.from(handles.active)) {
    try {
      a.cancel();
    } catch {
      // ignore
    }
  }
  handles.active.clear();
  handles.overlay.innerHTML = "";
}

function nextFrame(): Promise<void> {
  return new Promise((resolve) => window.requestAnimationFrame(() => resolve()));
}

function colorShapeSvg(color: CardColor): string {
  const base = `<svg viewBox="0 0 24 24" width="0.62em" height="0.62em" class="cc-corner-shape" aria-hidden="true" style="display:inline-block;flex-shrink:0">`;
  if (color === "red") return `${base}<circle cx="12" cy="12" r="8.5" fill="currentColor"/></svg>`;
  if (color === "yellow")
    return `${base}<path fill="currentColor" d="M12 2.4l2.9 6.1 6.7.9-4.9 4.7 1.2 6.6-5.9-3.2-5.9 3.2 1.2-6.6-4.9-4.7 6.7-.9z"/></svg>`;
  if (color === "green")
    return `${base}<path fill="currentColor" d="M12 2.5l9.5 9.5L12 21.5 2.5 12z"/></svg>`;
  return `${base}<path fill="currentColor" d="M12 3.2l9.6 16.8H2.4z"/></svg>`;
}

function cornerValueHtml(card: CardModel): string {
  if (card.kind === "number") return `<span>${card.number}</span>`;
  if (card.kind === "draw2") return `<span>+2</span>`;
  if (card.kind === "wild4") return `<span>+4</span>`;
  if (card.kind === "wild") {
    return `<svg viewBox="0 0 24 24" width="1em" height="1em" aria-hidden="true"><path fill="currentColor" d="M12 2.2l2.9 6.2 6.8.9-4.9 4.7 1.2 6.7-6-3.2-6 3.2 1.2-6.7-4.9-4.7 6.8-.9z"/></svg>`;
  }
  if (card.kind === "skip") {
    return `<svg viewBox="0 0 24 24" width="0.95em" height="0.95em" aria-hidden="true"><circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" stroke-width="3.2"/><line x1="6" y1="18" x2="18" y2="6" stroke="currentColor" stroke-width="3.2" stroke-linecap="round"/></svg>`;
  }
  return `<svg viewBox="0 0 24 24" width="1em" height="1em" aria-hidden="true"><path d="M4 8.5h13M13.5 4.5L18 8.5l-4.5 4" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M20 15.5H7M10.5 11.5L6 15.5l4.5 4" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
}

let wildClipSeq = 0;

function centerArtHtml(card: CardModel): string {
  if (card.kind === "number") {
    const bar = card.number === 6 || card.number === 9 ? "cc-num-bar" : "";
    return `<span class="cc-card-num ${bar}">${card.number}</span>`;
  }
  if (card.kind === "skip") {
    return `<svg viewBox="0 0 64 64" class="cc-center-svg" aria-hidden="true"><circle cx="32" cy="32" r="22" fill="none" stroke="currentColor" stroke-width="9"/><line x1="16.5" y1="47.5" x2="47.5" y2="16.5" stroke="currentColor" stroke-width="9" stroke-linecap="round"/></svg>`;
  }
  if (card.kind === "reverse") {
    return `<svg viewBox="0 0 64 64" class="cc-center-svg" aria-hidden="true"><path d="M13 22 H46" fill="none" stroke="currentColor" stroke-width="8" stroke-linecap="round"/><path d="M36 12 L49 22 L36 32" fill="none" stroke="currentColor" stroke-width="8" stroke-linecap="round" stroke-linejoin="round"/><path d="M51 42 H18" fill="none" stroke="currentColor" stroke-width="8" stroke-linecap="round"/><path d="M28 32 L15 42 L28 52" fill="none" stroke="currentColor" stroke-width="8" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  }
  if (card.kind === "draw2") return `<span class="cc-card-plus2">+2</span>`;
  const cid = `fx-wc-${++wildClipSeq}`;
  const quad = `<svg viewBox="0 0 64 64" class="cc-wild-svg" aria-hidden="true"><clipPath id="${cid}"><rect x="3" y="3" width="58" height="58" rx="13"/></clipPath><g clip-path="url(#${cid})"><rect x="3" y="3" width="29" height="29" fill="#f7b713"/><rect x="32" y="3" width="29" height="29" fill="#ef2e41"/><rect x="3" y="32" width="29" height="29" fill="#11a849"/><rect x="32" y="32" width="29" height="29" fill="#1677e8"/></g></svg>`;
  if (card.kind === "wild") return quad;
  return `<div class="cc-wild4-wrap">${quad}<span class="cc-wild4-text">+4</span></div>`;
}

/** Build an exact DOM card face matching Card.tsx pixel-for-pixel (never used for hidden opponent cards). */
export function buildCardFaceNode(card: CardModel, width: number): HTMLDivElement {
  const height = Math.round(width * 1.44);
  const isWild = card.color === "wild";
  const el = document.createElement("div");
  el.className = `cc-card ${card.chosenColor ? "chosen-ring" : ""}`;
  el.setAttribute("data-color", card.color);
  el.style.setProperty("--card-w", `${width}px`);
  el.style.setProperty("--card-h", `${height}px`);
  if (card.chosenColor) {
    el.style.setProperty("--chosen-color-hex", COLOR_HEX[card.chosenColor]);
  }
  const shape = isWild ? "" : colorShapeSvg(card.color as CardColor);
  const corner = cornerValueHtml(card);
  el.innerHTML = `<div class="cc-card-inner">
    ${isWild ? "" : `<div class="cc-card-diamond"></div>`}
    <div class="cc-card-corner tl">${corner}${shape}</div>
    <div class="cc-card-center ${isWild ? "wild-center" : ""}">${centerArtHtml(card)}</div>
    ${isWild ? "" : `<div class="cc-card-corner br">${corner}${shape}</div>`}
  </div>`;
  return el;
}

/** Build a lightweight card-back DOM node matching CardBack pixel-for-pixel. */
function makeCardBackEl(width: number): HTMLDivElement {
  const height = Math.round(width * 1.44);
  const el = document.createElement("div");
  el.className = "fx-card fx-card-back";
  el.style.width = `${width}px`;
  el.style.height = `${height}px`;
  el.style.borderRadius = `${Math.round(width * 0.14)}px`;
  el.style.padding = `${Math.max(3, Math.round(width * 0.055))}px`;
  el.innerHTML = `<div class="fx-card-back-inner" style="border-radius:${Math.round(
    width * 0.095
  )}px"><div class="fx-card-back-diamond"><span style="font-size:${Math.round(
    width * 0.27
  )}px">CC</span></div></div>`;
  return el;
}

/** Build a real two-sided 3D perspective card for authentic rotateY flips with specular sheen. */
function make3DFlipCard(card: CardModel, width: number, startsFaceDown = true): {
  scene: HTMLDivElement;
  inner: HTMLDivElement;
  sheen: HTMLDivElement;
} {
  const height = Math.round(width * 1.44);
  const scene = document.createElement("div");
  scene.className = "fx-card fx-flip-scene";
  scene.style.width = `${width}px`;
  scene.style.height = `${height}px`;

  const inner = document.createElement("div");
  inner.className = "fx-flip-card";

  const front = document.createElement("div");
  front.className = "fx-face-front";
  const faceNode = buildCardFaceNode(card, width);
  front.appendChild(faceNode);

  const sheen = document.createElement("div");
  sheen.className = "fx-flip-sheen";
  front.appendChild(sheen);

  const back = document.createElement("div");
  back.className = "fx-face-back";
  const backNode = makeCardBackEl(width);
  backNode.style.position = "static";
  backNode.style.filter = "none";
  back.appendChild(backNode);

  inner.appendChild(front);
  inner.appendChild(back);
  inner.style.transform = startsFaceDown ? "rotateY(180deg)" : "rotateY(0deg)";
  scene.appendChild(inner);

  return { scene, inner, sheen };
}

/** Shake an element horizontally (used for unplayable card tap & +4 table shake). */
export function shakeElement(
  el: HTMLElement | null,
  strength = 7,
  duration = dur(MOTION.invalidShake),
  active?: Set<Animation>
) {
  if (!el || isReducedMotion()) return;
  const base = el.style.transform || "";
  const kfs: Keyframe[] = [
    { transform: `${base} translate3d(0, 0, 0)` },
    { transform: `${base} translate3d(${-strength}px, 0, 0)` },
    { transform: `${base} translate3d(${strength}px, 0, 0)` },
    { transform: `${base} translate3d(${-Math.round(strength * 0.65)}px, 0, 0)` },
    { transform: `${base} translate3d(${Math.round(strength * 0.4)}px, 0, 0)` },
    { transform: `${base} translate3d(0, 0, 0)` },
  ];
  const a = el.animate(kfs, { duration, easing: "ease-out" });
  if (active) {
    active.add(a);
    a.onfinish = () => active.delete(a);
    a.oncancel = () => active.delete(a);
  }
}

/** Pop an element's scale cleanly (used for opponent count badge ticking & +N stack total). */
export function popBadge(
  el: HTMLElement | null,
  peak = 1.38,
  duration = dur(MOTION.badgePop),
  active?: Set<Animation>
) {
  if (!el) return;
  const kfs: Keyframe[] = isReducedMotion()
    ? [{ opacity: 0.65 }, { opacity: 1 }]
    : [
        { transform: "scale(1)" },
        { transform: `scale(${peak})` },
        { transform: "scale(0.94)" },
        { transform: "scale(1)" },
      ];
  const a = el.animate(kfs, { duration, easing: EASE.springLand });
  if (active) {
    active.add(a);
    a.onfinish = () => active.delete(a);
    a.oncancel = () => active.delete(a);
  }
}

/** Animate reverse arrows flipping & spinning with smooth easing. */
export function spinArrows(
  el: Element | null,
  direction: 1 | -1,
  active?: Set<Animation>
) {
  if (!el) return;
  const flip = direction === -1 ? "scaleX(-1)" : "scaleX(1)";
  const kfs: Keyframe[] = isReducedMotion()
    ? [{ opacity: 0.5 }, { opacity: 1 }]
    : [
        { transform: `translate(-50%, -50%) ${flip} rotate(0deg) scale(0.9)` },
        { transform: `translate(-50%, -50%) ${flip} rotate(180deg) scale(1.14)` },
        { transform: `translate(-50%, -50%) ${flip} rotate(360deg) scale(1)` },
      ];
  const a = el.animate(kfs, { duration: dur(MOTION.reverseSpin), easing: EASE.outSoft });
  if (active) {
    active.add(a);
    a.onfinish = () => active.delete(a);
    a.oncancel = () => active.delete(a);
  }
}

/** Subtle deck riffle shake/lift at the start of the opening deal. */
async function animateDeckRiffle(
  deckEl: HTMLElement | null,
  handles: AnimHandles,
  signal?: AbortSignal
): Promise<void> {
  if (!deckEl || isReducedMotion()) return;
  sfx.dealTick(0);
  await runAnim(
    deckEl,
    [
      { transform: "translate3d(0, 0, 0) scale(1)" },
      { transform: "translate3d(-3px, -5px, 0) rotate(-3deg) scale(1.04)" },
      { transform: "translate3d(3px, -3px, 0) rotate(2.5deg) scale(1.02)" },
      { transform: "translate3d(0, 0, 0) scale(1)" },
    ],
    { duration: dur(MOTION.dealRiffle), easing: EASE.outSoft },
    handles.active,
    signal
  );
}

/** 1. Opening deal: deck riffle → one-by-one curved flights (updating presentation store per card) → 3D flip into exact slots → opening card 3D flip. */
export async function animateDeal(
  handles: AnimHandles,
  opts: {
    deckEl: HTMLElement | null;
    deckPt: Point;
    discardPt: Point;
    seatOrder: string[];
    handSize: number;
    myId: string;
    myHand: CardModel[];
    openingCard: CardModel;
    openingColor: CardColor;
    pileCardWidth: number;
    handCardWidth: number;
    targetForPlayer: (id: string) => Point | null;
    getMySlotEl: (cardId: string) => HTMLElement | null;
    getOppBadgeEl: (id: string) => HTMLElement | null;
    getDiscardCardEl: () => HTMLElement | null;
    onReserveMyCard: (card: CardModel) => void;
    onCommitMyCard: (cardId: string) => void;
    onStepOpponent: (seatId: string) => void;
    onStepDeck: (delta: number) => void;
    onCommitOpeningCard: () => void;
    signal?: AbortSignal;
  }
): Promise<void> {
  if (isReducedMotion()) {
    for (const c of opts.myHand) {
      opts.onReserveMyCard(c);
      opts.onCommitMyCard(c.id);
    }
    opts.onCommitOpeningCard();
    await beat(dur(MOTION.reducedFade), opts.signal);
    return;
  }

  // Brief tactile riffle on the deck before the first card leaves
  await animateDeckRiffle(opts.deckEl, handles, opts.signal);
  if (opts.signal?.aborted) return;

  interface DealStep {
    id: string;
    isMe: boolean;
    myCard?: CardModel;
  }
  const steps: DealStep[] = [];
  let myCursor = 0;
  for (let r = 0; r < opts.handSize; r++) {
    for (const id of opts.seatOrder) {
      if (id === opts.myId) {
        if (myCursor < opts.myHand.length) {
          steps.push({ id, isMe: true, myCard: opts.myHand[myCursor++] });
        }
      } else {
        steps.push({ id, isMe: false });
      }
    }
  }

  const flyMs = dur(MOTION.dealCardFly);
  // Keep total deal unhurried & smooth: 2p~2.4s, 4p~2.9s, 7p~3.5s (every card dealt individually!)
  const maxStaggerBudget = Math.min(2650, Math.max(1250, steps.length * 86));
  const stepMs =
    steps.length > 1
      ? dur(Math.max(36, Math.min(108, Math.floor(maxStaggerBudget / (steps.length - 1)))))
      : 0;

  const flights: Promise<void>[] = [];

  for (let i = 0; i < steps.length; i++) {
    if (opts.signal?.aborted) break;
    const step = steps[i];

    // Step deck count down immediately as this card leaves the deck
    opts.onStepDeck(-1);
    sfx.dealTick(i);

    if (step.isMe && step.myCard) {
      const card = step.myCard;
      // Reserve slot in sorted hand BEFORE launching so neighbors open smoothly!
      opts.onReserveMyCard(card);
      // Wait a single frame for the DOM slot position to reflect layout
      await nextFrame();
      if (opts.signal?.aborted) break;

      const slotEl = opts.getMySlotEl(card.id);
      const toPt = getRectCenter(slotEl) ?? opts.targetForPlayer(opts.myId) ?? opts.discardPt;
      const toAngle = getElementAngle(slotEl);

      const { scene, inner, sheen } = make3DFlipCard(card, opts.handCardWidth, true);
      handles.overlay.appendChild(scene);

      const sway = (i % 2 === 0 ? -1 : 1) * 14;
      const flight = Promise.all([
        runAnim(
          scene,
          sampleArcKeyframes({
            from: opts.deckPt,
            to: toPt,
            arcLift: -32,
            arcSway: sway,
            rotStart: -8 + (i % 3) * 4,
            rotEnd: toAngle,
            scaleStart: opts.pileCardWidth > 0 ? Math.min(0.9, opts.pileCardWidth / opts.handCardWidth * 0.85) : 0.84,
            scalePeak: 1.06,
            scaleEnd: 1,
            opacityStart: 1,
            opacityEnd: 1,
            steps: 6,
          }),
          { duration: flyMs, easing: EASE.arc, fill: "both" },
          handles.active,
          opts.signal
        ),
        runAnim(
          inner,
          [
            { transform: "rotateY(180deg)", offset: 0 },
            { transform: "rotateY(180deg)", offset: 0.34 },
            { transform: "rotateY(0deg)", offset: 0.9 },
            { transform: "rotateY(0deg)", offset: 1 },
          ],
          { duration: flyMs, easing: EASE.flip, fill: "both" },
          handles.active,
          opts.signal
        ),
        runAnim(
          sheen,
          [
            { opacity: 0, transform: "translateX(-120%) skewX(-20deg)", offset: 0.45 },
            { opacity: 0.55, transform: "translateX(0%) skewX(-20deg)", offset: 0.7 },
            { opacity: 0, transform: "translateX(130%) skewX(-20deg)", offset: 0.95 },
          ],
          { duration: flyMs, easing: "ease-out", fill: "both" },
          handles.active,
          opts.signal
        ),
      ]).then(() => {
        scene.remove();
        if (!opts.signal?.aborted) {
          opts.onCommitMyCard(card.id);
        }
      });

      flights.push(flight);
    } else {
      const toPt = opts.targetForPlayer(step.id);
      if (toPt) {
        const back = makeCardBackEl(Math.round(opts.pileCardWidth * 0.72));
        handles.overlay.appendChild(back);
        const rot = ((i % 5) - 2) * 8;
        const flight = runAnim(
          back,
          sampleArcKeyframes({
            from: opts.deckPt,
            to: toPt,
            arcLift: -28,
            arcSway: (i % 2 === 0 ? -1 : 1) * 10,
            rotStart: -6,
            rotEnd: rot,
            scaleStart: 0.92,
            scalePeak: 1.0,
            scaleEnd: 0.68,
            opacityStart: 1,
            opacityEnd: 0,
            steps: 5,
          }),
          { duration: flyMs, easing: EASE.arc, fill: "both" },
          handles.active,
          opts.signal
        ).then(() => {
          back.remove();
          if (!opts.signal?.aborted) {
            opts.onStepOpponent(step.id);
            const badge = opts.getOppBadgeEl(step.id);
            if (badge) popBadge(badge, 1.24, dur(200), handles.active);
          }
        });
        flights.push(flight);
      }
    }

    if (i < steps.length - 1) {
      const ok = await beat(stepMs, opts.signal);
      if (!ok) break;
    }
  }

  await Promise.all(flights);
  if (opts.signal?.aborted) return;

  // Dramatic beat before flipping the opening number card onto the clean empty table
  const ok = await beat(dur(140), opts.signal);
  if (!ok) return;

  sfx.cardFlip();
  const openMs = dur(MOTION.dealOpenFly);
  const { scene, inner, sheen } = make3DFlipCard(opts.openingCard, opts.pileCardWidth, true);
  handles.overlay.appendChild(scene);

  await Promise.all([
    runAnim(
      scene,
      sampleArcKeyframes({
        from: opts.deckPt,
        to: opts.discardPt,
        arcLift: -54,
        rotStart: -4,
        rotEnd: 0,
        scaleStart: 0.96,
        scalePeak: 1.18,
        scaleEnd: 1,
        opacityStart: 1,
        opacityEnd: 1,
        steps: 6,
      }),
      { duration: openMs, easing: EASE.arc, fill: "both" },
      handles.active,
      opts.signal
    ),
    runAnim(
      inner,
      [
        { transform: "rotateY(180deg)", offset: 0 },
        { transform: "rotateY(90deg)", offset: 0.45 },
        { transform: "rotateY(0deg)", offset: 0.88 },
        { transform: "rotateY(0deg)", offset: 1 },
      ],
      { duration: openMs, easing: EASE.flip, fill: "both" },
      handles.active,
      opts.signal
    ),
    runAnim(
      sheen,
      [
        { opacity: 0, transform: "translateX(-120%) skewX(-20deg)", offset: 0.4 },
        { opacity: 0.7, transform: "translateX(0%) skewX(-20deg)", offset: 0.68 },
        { opacity: 0, transform: "translateX(130%) skewX(-20deg)", offset: 0.96 },
      ],
      { duration: openMs, easing: "ease-out", fill: "both" },
      handles.active,
      opts.signal
    ),
  ]);

  scene.remove();
  if (opts.signal?.aborted) return;

  opts.onCommitOpeningCard();
  sfx.cardLand(false);
  await nextFrame();
  const topEl = opts.getDiscardCardEl();
  if (topEl) {
    await runAnim(
      topEl,
      [{ transform: "scale(1.06)" }, { transform: "scale(0.97)" }, { transform: "scale(1)" }],
      { duration: dur(MOTION.dealOpenLand), easing: EASE.springLand },
      handles.active,
      opts.signal
    );
  }
}

/** 2 & 3. Play a card: mine lifts & arcs with wrist spin; opponent's leaves face-down and 3D-flips mid-arc. Previous top card stays visible underneath until landing! */
export async function animatePlayCard(
  handles: AnimHandles,
  opts: {
    card: CardModel;
    isMe: boolean;
    fromPt: Point;
    fromAngle?: number;
    toPt: Point;
    width: number;
    discardWrapEl: HTMLElement | null;
    onLand: () => void;
    signal?: AbortSignal;
  }
): Promise<void> {
  if (isReducedMotion()) {
    opts.onLand();
    if (opts.discardWrapEl) {
      await runAnim(opts.discardWrapEl, [{ opacity: 0.55 }, { opacity: 1 }], { duration: dur(MOTION.reducedFade) }, handles.active, opts.signal);
    }
    return;
  }

  const heavy = opts.card.kind === "wild4" || opts.card.kind === "skip";

  if (opts.isMe) {
    const ms = dur(MOTION.playMine);
    const { scene, inner, sheen } = make3DFlipCard(opts.card, opts.width, false);
    inner.style.transform = "rotateY(0deg)";
    handles.overlay.appendChild(scene);

    await Promise.all([
      runAnim(
        scene,
        sampleArcKeyframes({
          from: opts.fromPt,
          to: opts.toPt,
          arcLift: -64,
          arcSway: -12,
          rotStart: opts.fromAngle ?? -4,
          rotEnd: (Math.random() > 0.5 ? 1 : -1) * 4,
          scaleStart: 0.92,
          scalePeak: 1.18,
          scaleEnd: 1.0,
          opacityStart: 1,
          opacityEnd: 1,
          steps: 7,
        }),
        { duration: ms, easing: EASE.arc, fill: "both" },
        handles.active,
        opts.signal
      ),
      runAnim(
        sheen,
        [
          { opacity: 0, transform: "translateX(-120%) skewX(-20deg)", offset: 0.15 },
          { opacity: 0.45, transform: "translateX(0%) skewX(-20deg)", offset: 0.45 },
          { opacity: 0, transform: "translateX(130%) skewX(-20deg)", offset: 0.78 },
        ],
        { duration: ms, easing: "ease-out", fill: "both" },
        handles.active,
        opts.signal
      ),
    ]);

    scene.remove();
    if (opts.signal?.aborted) return;
    opts.onLand();
    sfx.cardLand(heavy);
    if (opts.discardWrapEl) {
      await runAnim(
        opts.discardWrapEl,
        [{ transform: "scale(0.95)" }, { transform: "scale(1.06)" }, { transform: "scale(1)" }],
        { duration: dur(MOTION.landBounce), easing: EASE.springLand },
        handles.active,
        opts.signal
      );
    }
    return;
  }

  // Opponent play: true 3D flip mid-arc from card back into public face card!
  const ms = dur(MOTION.playOpponent);
  const { scene, inner, sheen } = make3DFlipCard(opts.card, opts.width, true);
  handles.overlay.appendChild(scene);
  sfx.cardFlip();

  await Promise.all([
    runAnim(
      scene,
      sampleArcKeyframes({
        from: opts.fromPt,
        to: opts.toPt,
        arcLift: -48,
        rotStart: -14,
        rotEnd: 3,
        scaleStart: 0.62,
        scalePeak: 1.15,
        scaleEnd: 1.0,
        opacityStart: 1,
        opacityEnd: 1,
        steps: 7,
      }),
      { duration: ms, easing: EASE.arc, fill: "both" },
      handles.active,
      opts.signal
    ),
    runAnim(
      inner,
      [
        { transform: "rotateY(180deg)", offset: 0 },
        { transform: "rotateY(180deg)", offset: 0.12 },
        { transform: "rotateY(90deg)", offset: 0.44 },
        { transform: "rotateY(0deg)", offset: 0.8 },
        { transform: "rotateY(0deg)", offset: 1 },
      ],
      { duration: ms, easing: EASE.flip, fill: "both" },
      handles.active,
      opts.signal
    ),
    runAnim(
      sheen,
      [
        { opacity: 0, transform: "translateX(-120%) skewX(-20deg)", offset: 0.42 },
        { opacity: 0.62, transform: "translateX(0%) skewX(-20deg)", offset: 0.68 },
        { opacity: 0, transform: "translateX(130%) skewX(-20deg)", offset: 0.94 },
      ],
      { duration: ms, easing: "ease-out", fill: "both" },
      handles.active,
      opts.signal
    ),
  ]);

  scene.remove();
  if (opts.signal?.aborted) return;
  opts.onLand();
  sfx.cardLand(heavy);
  if (opts.discardWrapEl) {
    await runAnim(
      opts.discardWrapEl,
      [{ transform: "scale(0.95)" }, { transform: "scale(1.06)" }, { transform: "scale(1)" }],
      { duration: dur(MOTION.landBounce), easing: EASE.springLand },
      handles.active,
      opts.signal
    );
  }
}

/** 4 & 5. Single draw: mine opens a sorted gap, flies along arc & 3D-flips right into exact slot angle; opponent receives card back & pops badge. */
export async function animateDrawSingle(
  handles: AnimHandles,
  opts: {
    isMe: boolean;
    card?: CardModel;
    deckPt: Point;
    fallbackToPt: Point;
    width: number;
    getMySlotEl?: () => HTMLElement | null;
    getOpponentBadgeEl?: () => HTMLElement | null;
    onReserve?: () => void;
    onLand: () => void;
    signal?: AbortSignal;
  }
): Promise<void> {
  if (isReducedMotion()) {
    opts.onReserve?.();
    opts.onLand();
    const badge = opts.getOpponentBadgeEl?.();
    if (!opts.isMe && badge) popBadge(badge, 1.25, dur(200), handles.active);
    return;
  }

  if (opts.isMe && opts.card) {
    opts.onReserve?.();
    await nextFrame();
    if (opts.signal?.aborted) return;
    const slotEl = opts.getMySlotEl?.() ?? null;
    const toPt = getRectCenter(slotEl) ?? opts.fallbackToPt;
    const toAngle = getElementAngle(slotEl);
    const ms = dur(MOTION.drawMine);

    sfx.cardFlip();
    const { scene, inner, sheen } = make3DFlipCard(opts.card, opts.width, true);
    handles.overlay.appendChild(scene);

    await Promise.all([
      runAnim(
        scene,
        sampleArcKeyframes({
          from: opts.deckPt,
          to: toPt,
          arcLift: -40,
          arcSway: -16,
          rotStart: -6,
          rotEnd: toAngle,
          scaleStart: 0.92,
          scalePeak: 1.12,
          scaleEnd: 1,
          opacityStart: 1,
          opacityEnd: 1,
          steps: 7,
        }),
        { duration: ms, easing: EASE.arc, fill: "both" },
        handles.active,
        opts.signal
      ),
      runAnim(
        inner,
        [
          { transform: "rotateY(180deg)", offset: 0 },
          { transform: "rotateY(180deg)", offset: 0.16 },
          { transform: "rotateY(90deg)", offset: 0.48 },
          { transform: "rotateY(0deg)", offset: 0.86 },
          { transform: "rotateY(0deg)", offset: 1 },
        ],
        { duration: ms, easing: EASE.flip, fill: "both" },
        handles.active,
        opts.signal
      ),
      runAnim(
        sheen,
        [
          { opacity: 0, transform: "translateX(-120%) skewX(-20deg)", offset: 0.44 },
          { opacity: 0.6, transform: "translateX(0%) skewX(-20deg)", offset: 0.72 },
          { opacity: 0, transform: "translateX(130%) skewX(-20deg)", offset: 0.96 },
        ],
        { duration: ms, easing: "ease-out", fill: "both" },
        handles.active,
        opts.signal
      ),
    ]);

    scene.remove();
    if (!opts.signal?.aborted) {
      opts.onLand();
      sfx.cardLand(false);
    }
    return;
  }

  // Opponent single draw (face-down card back only)
  const back = makeCardBackEl(Math.round(opts.width * 0.84));
  handles.overlay.appendChild(back);
  await runAnim(
    back,
    sampleArcKeyframes({
      from: opts.deckPt,
      to: opts.fallbackToPt,
      arcLift: -38,
      rotStart: -5,
      rotEnd: 10,
      scaleStart: 0.9,
      scalePeak: 0.96,
      scaleEnd: 0.66,
      opacityStart: 1,
      opacityEnd: 0,
      steps: 6,
    }),
    { duration: dur(MOTION.drawOpponent), easing: EASE.arc, fill: "both" },
    handles.active,
    opts.signal
  );
  back.remove();
  if (!opts.signal?.aborted) {
    opts.onLand();
    const badge = opts.getOpponentBadgeEl?.();
    if (badge) popBadge(badge, 1.38, dur(260), handles.active);
  }
}

/** 6. Uncapped penalty stack: EVERY card launches individually with running +N counter, deck countdown, and per-slot landing for me! */
export async function animatePenaltyStack(
  handles: AnimHandles,
  opts: {
    isMe: boolean;
    deckPt: Point;
    toPt: Point;
    pileCardWidth: number;
    handCardWidth: number;
    penaltyCount: number;
    /** Exact new cards added to my hand (only provided when isMe === true). */
    myAddedCards?: CardModel[];
    includeBonus: boolean;
    getMySlotEl?: (cardId: string) => HTMLElement | null;
    getOpponentBadgeEl?: () => HTMLElement | null;
    onReserveMyCard?: (card: CardModel) => void;
    onCommitMyCard?: (cardId: string) => void;
    onStepOpponent?: () => void;
    onStepDeck?: (delta: number) => void;
    signal?: AbortSignal;
  }
): Promise<void> {
  const count = Math.max(1, opts.penaltyCount);

  if (isReducedMotion()) {
    if (opts.myAddedCards) {
      for (const c of opts.myAddedCards) {
        opts.onReserveMyCard?.(c);
        opts.onCommitMyCard?.(c.id);
      }
    }
    const tag = document.createElement("div");
    tag.className = "fx-running-count";
    tag.textContent = opts.includeBonus ? `+${count} + BONUS` : `+${count}`;
    tag.style.left = `${opts.toPt.x}px`;
    tag.style.top = `${Math.max(52, opts.toPt.y - 44)}px`;
    handles.overlay.appendChild(tag);
    await runAnim(
      tag,
      [{ opacity: 0 }, { opacity: 1, offset: 0.15 }, { opacity: 1, offset: 0.8 }, { opacity: 0 }],
      { duration: dur(520) },
      handles.active,
      opts.signal
    );
    tag.remove();
    return;
  }

  // Adaptive cadence so EVERY card launches individually — even 20 cards finish smoothly (~1.6s)!
  const flyMs = dur(count >= 12 ? 250 : MOTION.penaltyCardFly);
  const maxStaggerBudget = Math.min(1150, Math.max(360, count * 105));
  const stepMs =
    count > 1
      ? dur(Math.max(34, Math.min(125, Math.floor(maxStaggerBudget / (count - 1)))))
      : 0;

  const counterEl = document.createElement("div");
  counterEl.className = "fx-running-count";
  counterEl.style.left = `${opts.toPt.x}px`;
  // Anchor centered over opponent avatars (avoids colliding with the upper row in 7p phone layout); float above my hand.
  counterEl.style.top = opts.isMe
    ? `${Math.max(54, opts.toPt.y - 52)}px`
    : `${Math.max(52, opts.toPt.y + 4)}px`;
  counterEl.textContent = "+0";
  handles.overlay.appendChild(counterEl);

  let landed = 0;
  const flights: Promise<void>[] = [];
  const added = opts.myAddedCards ?? [];

  for (let i = 0; i < count; i++) {
    if (opts.signal?.aborted) break;
    opts.onStepDeck?.(-1);
    sfx.dealTick(i);

    const spreadX = count <= 1 ? 0 : ((i % 7) - 3) * 8;
    const sway = (i % 2 === 0 ? -1 : 1) * 14;
    const myCard = opts.isMe && i < added.length ? added[i] : null;

    if (myCard) {
      opts.onReserveMyCard?.(myCard);
      await nextFrame();
      if (opts.signal?.aborted) break;
      const slotEl = opts.getMySlotEl?.(myCard.id) ?? null;
      const target = getRectCenter(slotEl) ?? { x: opts.toPt.x + spreadX, y: opts.toPt.y };
      const targetAngle = getElementAngle(slotEl);
      const { scene, inner } = make3DFlipCard(myCard, opts.handCardWidth, true);
      handles.overlay.appendChild(scene);

      flights.push(
        Promise.all([
          runAnim(
            scene,
            sampleArcKeyframes({
              from: opts.deckPt,
              to: target,
              arcLift: -30,
              arcSway: sway,
              rotStart: -8 + (i % 4) * 4,
              rotEnd: targetAngle,
              scaleStart: 0.88,
              scalePeak: 1.05,
              scaleEnd: 1,
              opacityStart: 1,
              opacityEnd: 1,
              steps: 5,
            }),
            { duration: flyMs, easing: EASE.arc, fill: "both" },
            handles.active,
            opts.signal
          ),
          runAnim(
            inner,
            [
              { transform: "rotateY(180deg)", offset: 0 },
              { transform: "rotateY(180deg)", offset: 0.32 },
              { transform: "rotateY(0deg)", offset: 0.92 },
            ],
            { duration: flyMs, easing: EASE.flip, fill: "both" },
            handles.active,
            opts.signal
          ),
        ]).then(() => {
          scene.remove();
          if (opts.signal?.aborted) return;
          opts.onCommitMyCard?.(myCard.id);
          landed++;
          counterEl.textContent = `+${landed}`;
          counterEl.animate(
            [
              { transform: "translate(-50%, -50%) scale(1.28)" },
              { transform: "translate(-50%, -50%) scale(1)" },
            ],
            { duration: 130, easing: EASE.springLand }
          );
        })
      );
    } else {
      const back = makeCardBackEl(Math.round(opts.pileCardWidth * 0.78));
      handles.overlay.appendChild(back);
      const rot = -10 + (i % 5) * 5;
      flights.push(
        runAnim(
          back,
          sampleArcKeyframes({
            from: opts.deckPt,
            to: { x: opts.toPt.x + spreadX, y: opts.toPt.y },
            arcLift: -28,
            arcSway: sway,
            rotStart: -4,
            rotEnd: rot,
            scaleStart: 0.88,
            scalePeak: 0.98,
            scaleEnd: 0.68,
            opacityStart: 1,
            opacityEnd: 0,
            steps: 5,
          }),
          { duration: flyMs, easing: EASE.arc, fill: "both" },
          handles.active,
          opts.signal
        ).then(() => {
          back.remove();
          if (opts.signal?.aborted) return;
          landed++;
          counterEl.textContent = `+${landed}`;
          counterEl.animate(
            [
              { transform: "translate(-50%, -50%) scale(1.26)" },
              { transform: "translate(-50%, -50%) scale(1)" },
            ],
            { duration: 130, easing: EASE.springLand }
          );
          if (!opts.isMe) {
            opts.onStepOpponent?.();
            const badge = opts.getOpponentBadgeEl?.();
            if (badge) popBadge(badge, 1.24, 160, handles.active);
          }
        })
      );
    }

    if (i < count - 1) {
      const ok = await beat(stepMs, opts.signal);
      if (!ok) break;
    }
  }

  await Promise.all(flights);
  if (opts.signal?.aborted) {
    counterEl.remove();
    return;
  }

  if (opts.includeBonus) {
    const ok = await beat(dur(MOTION.penaltyBonusPause), opts.signal);
    if (!ok) {
      counterEl.remove();
      return;
    }
    counterEl.textContent = "BONUS!";
    counterEl.classList.add("is-bonus");
    sfx.colorBurst();
    const bonusEl = makeCardBackEl(Math.round(opts.pileCardWidth * 0.88));
    bonusEl.classList.add("fx-bonus-glow");
    handles.overlay.appendChild(bonusEl);
    await runAnim(
      bonusEl,
      sampleArcKeyframes({
        from: opts.deckPt,
        to: opts.toPt,
        arcLift: -44,
        rotStart: -6,
        rotEnd: 3,
        scaleStart: 0.92,
        scalePeak: 1.15,
        scaleEnd: 1,
        opacityStart: 1,
        opacityEnd: 0,
        steps: 6,
      }),
      { duration: dur(MOTION.penaltyBonusFly), easing: EASE.arc, fill: "both" },
      handles.active,
      opts.signal
    );
    bonusEl.remove();
  }

  await runAnim(counterEl, [{ opacity: 1 }, { opacity: 0 }], { duration: dur(220) }, handles.active, opts.signal);
  counterEl.remove();
}

/** 8. Skip stamp + expanding impact ring on skipped player's avatar. */
export async function animateSkipStamp(
  handles: AnimHandles,
  targetPt: Point,
  signal?: AbortSignal
): Promise<void> {
  const ring = document.createElement("div");
  ring.className = "fx-impact-ring";
  ring.style.left = `${targetPt.x}px`;
  ring.style.top = `${targetPt.y}px`;
  if (!isReducedMotion()) handles.overlay.appendChild(ring);

  const el = document.createElement("div");
  el.className = "fx-skip-stamp";
  el.textContent = "SKIP!";
  el.style.left = `${targetPt.x}px`;
  el.style.top = `${targetPt.y}px`;
  handles.overlay.appendChild(el);

  const ms = dur(MOTION.skipStamp);
  await Promise.all([
    isReducedMotion()
      ? Promise.resolve()
      : runAnim(
          ring,
          [
            { opacity: 0.9, transform: "translate(-50%, -50%) scale(0.45)" },
            { opacity: 0, transform: "translate(-50%, -50%) scale(2.1)" },
          ],
          { duration: Math.round(ms * 0.72), easing: EASE.outSoft },
          handles.active,
          signal
        ),
    runAnim(
      el,
      isReducedMotion()
        ? [{ opacity: 0 }, { opacity: 1, offset: 0.25 }, { opacity: 1, offset: 0.75 }, { opacity: 0 }]
        : [
            { opacity: 0, transform: "translate(-50%, -50%) rotate(-18deg) scale(2.2)" },
            { opacity: 1, transform: "translate(-50%, -50%) rotate(-14deg) scale(0.92)", offset: 0.3 },
            { opacity: 1, transform: "translate(-50%, -50%) rotate(-14deg) scale(1.04)", offset: 0.72 },
            { opacity: 0, transform: "translate(-50%, -50%) rotate(-12deg) scale(1.12)" },
          ],
      { duration: ms, easing: "ease-out" },
      handles.active,
      signal
    ),
  ]);
  ring.remove();
  el.remove();
}

/** 9. Dual-ring Wild chosen-color burst radiating from the discard pile. */
export async function animateWildBurst(
  handles: AnimHandles,
  centerPt: Point,
  color: CardColor,
  signal?: AbortSignal
): Promise<void> {
  sfx.colorBurst();
  const ms = dur(MOTION.wildBurst);

  const makeRing = (size: number, delay: number) => {
    const ring = document.createElement("div");
    ring.className = "fx-wild-burst";
    ring.style.width = `${size}px`;
    ring.style.height = `${size}px`;
    ring.style.left = `${centerPt.x}px`;
    ring.style.top = `${centerPt.y}px`;
    ring.style.borderColor = COLOR_HEX[color];
    ring.style.background = `radial-gradient(circle, ${COLOR_HEX[color]}66 0%, transparent 70%)`;
    handles.overlay.appendChild(ring);
    return runAnim(
      ring,
      isReducedMotion()
        ? [{ opacity: 0 }, { opacity: 0.85, offset: 0.3 }, { opacity: 0 }]
        : [
            { opacity: 0.92, transform: "translate(-50%, -50%) scale(0.28)" },
            { opacity: 0.55, transform: "translate(-50%, -50%) scale(1.75)", offset: 0.55 },
            { opacity: 0, transform: "translate(-50%, -50%) scale(2.7)" },
          ],
      { duration: ms, delay, easing: EASE.outSoft, fill: "both" },
      handles.active,
      signal
    ).then(() => ring.remove());
  };

  await Promise.all([makeRing(120, 0), isReducedMotion() ? Promise.resolve() : makeRing(92, dur(90))]);
}

/** 10. Big pop-up banner text (UNO!, CAUGHT!, #1 WINNER!) & directional confetti burst. */
export async function animatePopupText(
  handles: AnimHandles,
  text: string,
  tone: "uno" | "catch" | "win",
  duration = dur(MOTION.popupUno),
  signal?: AbortSignal
): Promise<void> {
  const el = document.createElement("div");
  el.className = `fx-popup-text tone-${tone}`;
  el.textContent = text;
  handles.overlay.appendChild(el);

  await runAnim(
    el,
    isReducedMotion()
      ? [{ opacity: 0 }, { opacity: 1, offset: 0.2 }, { opacity: 1, offset: 0.8 }, { opacity: 0 }]
      : [
          { opacity: 0, transform: "translate(-50%, -50%) scale(0.45)" },
          { opacity: 1, transform: "translate(-50%, -50%) scale(1.16)", offset: 0.22 },
          { opacity: 1, transform: "translate(-50%, -50%) scale(1)", offset: 0.36 },
          { opacity: 1, transform: "translate(-50%, -50%) scale(1.02)", offset: 0.8 },
          { opacity: 0, transform: "translate(-50%, -58%) scale(1.1)" },
        ],
    { duration, easing: EASE.springLand },
    handles.active,
    signal
  );
  el.remove();
}

export function spawnConfettiBurst(handles: AnimHandles, count = 34) {
  if (isReducedMotion()) return;
  const palette = ["#ef2e41", "#ffd53a", "#11a849", "#1677e8", "#ff6ea8", "#ffffff"];
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  for (let i = 0; i < count; i++) {
    const piece = document.createElement("div");
    piece.className = "fx-confetti";
    piece.style.background = palette[i % palette.length];
    piece.style.left = `${vw * 0.12 + Math.random() * vw * 0.76}px`;
    piece.style.top = "-18px";
    handles.overlay.appendChild(piece);
    const drift = (Math.random() - 0.5) * 210;
    const rot = (Math.random() > 0.5 ? 1 : -1) * (360 + Math.random() * 360);
    const duration = 1250 + Math.random() * 800;
    const delay = Math.random() * 280;
    runAnim(
      piece,
      [
        { opacity: 1, transform: `translate3d(0, 0, 0) rotate(0deg)` },
        {
          opacity: 1,
          transform: `translate3d(${drift * 0.6}px, ${vh * 0.55}px, 0) rotate(${rot * 0.5}deg)`,
          offset: 0.6,
        },
        { opacity: 0, transform: `translate3d(${drift}px, ${vh + 40}px, 0) rotate(${rot}deg)` },
      ],
      { duration, delay, easing: "cubic-bezier(0.2, 0.6, 0.4, 1)", fill: "both" },
      handles.active
    ).then(() => piece.remove());
  }
}

/** 11. Reshuffle: cards fan out from beneath the top discard card and sweep along high arcs back into the draw deck. */
export async function animateReshuffle(
  handles: AnimHandles,
  discardPt: Point,
  deckPt: Point,
  width: number,
  onSweepMid?: () => void,
  signal?: AbortSignal
): Promise<void> {
  if (isReducedMotion()) {
    onSweepMid?.();
    return;
  }
  sfx.reshuffle();
  const ms = dur(MOTION.reshuffleSweep);
  const flights: Promise<void>[] = [];
  for (let i = 0; i < 6; i++) {
    const el = makeCardBackEl(Math.round(width * 0.84));
    handles.overlay.appendChild(el);
    flights.push(
      runAnim(
        el,
        sampleArcKeyframes({
          from: { x: discardPt.x + (i - 2.5) * 8, y: discardPt.y + (i % 2 === 0 ? -4 : 4) },
          to: deckPt,
          arcLift: -48 - (i % 2) * 16,
          rotStart: -12 + i * 5,
          rotEnd: 0,
          scaleStart: 0.9,
          scalePeak: 1.0,
          scaleEnd: 0.88,
          opacityStart: 0.95,
          opacityEnd: 0,
          steps: 6,
        }),
        { duration: ms, delay: i * dur(68), easing: EASE.arc, fill: "both" },
        handles.active,
        signal
      ).then(() => el.remove())
    );
  }
  await beat(Math.round(ms * 0.55), signal);
  if (!signal?.aborted) onSweepMid?.();
  await Promise.all(flights);
}
