import type { CardColor } from "../shared/engine";

export interface Point {
  x: number;
  y: number;
}

export function getRectCenter(el: Element | null | undefined): Point | null {
  if (!el) return null;
  const r = el.getBoundingClientRect();
  if (r.width === 0 && r.height === 0) return null;
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
}

export function isReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches)
  );
}

/** Build a lightweight card-back DOM node matching .card-back visually without React re-renders. */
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

/** Clone a real rendered card node (or fall back to a card back) for crisp face-up flights. */
export function cloneCardVisual(sourceEl: Element | null | undefined, width: number): HTMLDivElement {
  const height = Math.round(width * 1.44);
  const wrap = document.createElement("div");
  wrap.className = "fx-card";
  wrap.style.width = `${width}px`;
  wrap.style.height = `${height}px`;
  const innerCard = sourceEl?.querySelector(".cc-card") ?? (sourceEl?.classList.contains("cc-card") ? sourceEl : null);
  if (innerCard) {
    const clone = innerCard.cloneNode(true) as HTMLElement;
    clone.style.setProperty("--card-w", `${width}px`);
    clone.style.setProperty("--card-h", `${height}px`);
    clone.style.width = `${width}px`;
    clone.style.height = `${height}px`;
    wrap.appendChild(clone);
    return wrap;
  }
  return makeCardBackEl(width);
}

function pos(x: number, y: number, extra = ""): string {
  return `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) translate(-50%, -50%) ${extra}`.trim();
}

function waitMs(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function runAnim(
  el: HTMLElement,
  keyframes: Keyframe[],
  options: KeyframeAnimationOptions,
  activeSet: Set<Animation>
): Promise<void> {
  return new Promise((resolve) => {
    const anim = el.animate(keyframes, options);
    activeSet.add(anim);
    const done = () => {
      activeSet.delete(anim);
      resolve();
    };
    anim.onfinish = done;
    anim.oncancel = done;
  });
}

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

/** Shake an element horizontally (used for unplayable card tap & +4 table shake). */
export function shakeElement(el: HTMLElement | null, strength = 7, duration = 300, active?: Set<Animation>) {
  if (!el || isReducedMotion()) return;
  const kfs: Keyframe[] = [
    { transform: "translate3d(0, 0, 0)" },
    { transform: `translate3d(${-strength}px, 0, 0)` },
    { transform: `translate3d(${strength}px, 0, 0)` },
    { transform: `translate3d(${-Math.round(strength * 0.65)}px, 0, 0)` },
    { transform: `translate3d(${Math.round(strength * 0.45)}px, 0, 0)` },
    { transform: "translate3d(0, 0, 0)" },
  ];
  const a = el.animate(kfs, { duration, easing: "ease-out" });
  if (active) {
    active.add(a);
    a.onfinish = () => active.delete(a);
    a.oncancel = () => active.delete(a);
  }
}

/** Pop an element's scale cleanly (used for opponent count badge ticking up & +N stack total). */
export function popBadge(el: HTMLElement | null, peak = 1.38, duration = 340, active?: Set<Animation>) {
  if (!el) return;
  const kfs: Keyframe[] = isReducedMotion()
    ? [{ opacity: 0.6 }, { opacity: 1 }]
    : [
        { transform: "scale(1)" },
        { transform: `scale(${peak})` },
        { transform: "scale(0.94)" },
        { transform: "scale(1)" },
      ];
  const a = el.animate(kfs, { duration, easing: "cubic-bezier(0.2, 1.3, 0.35, 1)" });
  if (active) {
    active.add(a);
    a.onfinish = () => active.delete(a);
    a.oncancel = () => active.delete(a);
  }
}

/** Animate reverse arrows spinning + flipping cleanly. */
export function spinArrows(el: Element | null, direction: 1 | -1, active?: Set<Animation>) {
  if (!el) return;
  const flip = direction === -1 ? "scaleX(-1)" : "scaleX(1)";
  const kfs: Keyframe[] = isReducedMotion()
    ? [{ opacity: 0.5 }, { opacity: 1 }]
    : [
        { transform: `translate(-50%, -50%) ${flip} rotate(0deg) scale(0.9)` },
        { transform: `translate(-50%, -50%) ${flip} rotate(180deg) scale(1.12)` },
        { transform: `translate(-50%, -50%) ${flip} rotate(360deg) scale(1)` },
      ];
  const a = el.animate(kfs, { duration: 560, easing: "cubic-bezier(0.22, 1, 0.36, 1)" });
  if (active) {
    active.add(a);
    a.onfinish = () => active.delete(a);
    a.oncancel = () => active.delete(a);
  }
}

/** 1. Deal animation: cards fly one-by-one round-robin into exact hand slots (flipping as each lands) and opponent badges tick up 0 → 1 → 2..., then opening card flips onto discard. */
export async function animateDeal(
  handles: AnimHandles,
  opts: {
    deckPt: Point;
    discardPt: Point;
    seatOrder: string[];
    handSize: number;
    myId: string;
    targetForPlayer: (id: string) => Point | null;
    badgeForPlayer?: (id: string) => HTMLElement | null;
    getLiveSeatCount?: (id: string) => number | null;
    cardWidth: number;
    discardEl: HTMLElement | null;
    discardUnderEls?: HTMLElement[];
    handSlotEls: HTMLElement[];
    openingCardEl: HTMLElement | null;
  }
): Promise<void> {
  const underEls = opts.discardUnderEls ?? [];

  if (isReducedMotion()) {
    const fadeEls = [...opts.handSlotEls, ...underEls, opts.openingCardEl].filter(Boolean) as HTMLElement[];
    await Promise.all(
      fadeEls.map((el) => runAnim(el, [{ opacity: 0 }, { opacity: 1 }], { duration: 280, fill: "both" }, handles.active))
    );
    return;
  }

  // Hide my hand cards, opening card, and decorative under-layers until each lands
  for (const s of opts.handSlotEls) s.style.opacity = "0";
  for (const u of underEls) u.style.opacity = "0";
  if (opts.openingCardEl) opts.openingCardEl.style.opacity = "0";

  // Track opponent badge elements and start them at 0 so they tick up card by card
  const oppBadgeEls = new Map<string, HTMLElement>();
  const oppCounts = new Map<string, number>();
  for (const id of opts.seatOrder) {
    if (id === opts.myId) continue;
    const badge = opts.badgeForPlayer?.(id) ?? null;
    if (badge) {
      oppBadgeEls.set(id, badge);
      oppCounts.set(id, 0);
      badge.textContent = "0";
    }
  }

  interface DealStep {
    id: string;
    isMe: boolean;
    pt: Point;
    mySlotIdx: number;
  }

  const steps: DealStep[] = [];
  let mySlotCursor = 0;
  for (let r = 0; r < opts.handSize; r++) {
    for (const id of opts.seatOrder) {
      const isMe = id === opts.myId;
      let pt: Point | null = null;
      let mySlotIdx = -1;
      if (isMe && mySlotCursor < opts.handSlotEls.length) {
        mySlotIdx = mySlotCursor++;
        pt = getRectCenter(opts.handSlotEls[mySlotIdx]) ?? opts.targetForPlayer(id);
      } else {
        pt = opts.targetForPlayer(id);
      }
      if (pt) {
        steps.push({ id, isMe, pt, mySlotIdx });
      }
    }
  }

  const flyDuration = 340;
  const maxStaggerWindow = Math.min(2050, Math.max(900, steps.length * 76));
  const stepMs =
    steps.length > 1
      ? Math.max(36, Math.min(92, Math.floor(maxStaggerWindow / (steps.length - 1))))
      : 0;

  const timers: number[] = [];
  const flyPromises: Promise<void>[] = [];
  const flipPromises: Promise<void>[] = [];

  try {
    for (let i = 0; i < steps.length; i++) {
      const step = steps[i];
      const delay = i * stepMs;
      const rot = ((i % 5) - 2) * 7;
      const el = makeCardBackEl(Math.round(opts.cardWidth * (step.isMe ? 0.84 : 0.74)));
      el.style.opacity = "0";
      handles.overlay.appendChild(el);

      const flyP = runAnim(
        el,
        [
          { opacity: 0, transform: pos(opts.deckPt.x, opts.deckPt.y, "scale(0.84)") },
          { opacity: 1, transform: pos(opts.deckPt.x, opts.deckPt.y, "scale(0.92)"), offset: 0.1 },
          { opacity: 1, transform: pos(step.pt.x, step.pt.y, `rotate(${rot}deg) scale(${step.isMe ? 0.96 : 0.78})`), offset: 0.88 },
          { opacity: 0, transform: pos(step.pt.x, step.pt.y, `rotate(${rot}deg) scale(${step.isMe ? 0.92 : 0.7})`) },
        ],
        { duration: flyDuration, delay, easing: "cubic-bezier(0.22, 0.85, 0.25, 1)", fill: "both" },
        handles.active
      ).then(() => el.remove());
      flyPromises.push(flyP);

      if (step.isMe && step.mySlotIdx >= 0) {
        const slotEl = opts.handSlotEls[step.mySlotIdx];
        if (slotEl) {
          const flipP = new Promise<void>((resolve) => {
            const tid = window.setTimeout(() => {
              if (!slotEl.isConnected) {
                resolve();
                return;
              }
              slotEl.style.opacity = "1";
              const base = slotEl.style.transform || "";
              runAnim(
                slotEl,
                [
                  { opacity: 0.25, transform: `${base} scaleX(0.06) scale(0.92)` },
                  { opacity: 1, transform: `${base} scaleX(1.05) scale(1.03)`, offset: 0.65 },
                  { opacity: 1, transform: `${base} scaleX(1) scale(1)` },
                ],
                { duration: 280, easing: "cubic-bezier(0.2, 0.9, 0.3, 1.1)", fill: "none" },
                handles.active
              ).then(() => resolve());
            }, delay + Math.max(0, flyDuration - 50));
            timers.push(tid);
          });
          flipPromises.push(flipP);
        }
      } else if (!step.isMe) {
        const badgeEl = oppBadgeEls.get(step.id);
        if (badgeEl) {
          const tid = window.setTimeout(() => {
            if (!badgeEl.isConnected) return;
            const nextCount = (oppCounts.get(step.id) ?? 0) + 1;
            oppCounts.set(step.id, nextCount);
            badgeEl.textContent = String(nextCount);
            popBadge(badgeEl, 1.24, 220, handles.active);
          }, delay + Math.max(0, flyDuration - 40));
          timers.push(tid);
        }
      }
    }

    // Wait for every dealt card to land and flip face up
    await Promise.all([...flyPromises, ...flipPromises]);

    // Flip opening card from deck onto the discard pile
    const openFly = makeCardBackEl(opts.cardWidth);
    handles.overlay.appendChild(openFly);
    const openPromise = runAnim(
      openFly,
      [
        { opacity: 1, transform: pos(opts.deckPt.x, opts.deckPt.y, "scaleX(1) scale(0.96)") },
        {
          opacity: 1,
          transform: pos((opts.deckPt.x + opts.discardPt.x) / 2, opts.deckPt.y - 28, "scaleX(0.04) scale(1.08)"),
          offset: 0.5,
        },
        { opacity: 0, transform: pos(opts.discardPt.x, opts.discardPt.y, "scaleX(1) scale(1)") },
      ],
      { duration: 420, easing: "cubic-bezier(0.22, 0.85, 0.25, 1)", fill: "both" },
      handles.active
    ).then(() => {
      openFly.remove();
      for (const u of underEls) {
        u.style.opacity = "1";
        runAnim(u, [{ opacity: 0 }, { opacity: 1 }], { duration: 240, easing: "ease-out" }, handles.active);
      }
      if (opts.openingCardEl) {
        opts.openingCardEl.style.opacity = "1";
        return runAnim(
          opts.openingCardEl,
          [
            { opacity: 0.35, transform: "scaleX(0.08) scale(1.08)" },
            { opacity: 1, transform: "scaleX(1.04) scale(1.03)", offset: 0.6 },
            { opacity: 1, transform: "scaleX(1) scale(1)" },
          ],
          { duration: 280, easing: "cubic-bezier(0.2, 0.9, 0.3, 1.05)" },
          handles.active
        );
      }
      return undefined;
    });

    await openPromise;
  } finally {
    for (const tid of timers) window.clearTimeout(tid);
    for (const s of opts.handSlotEls) s.style.opacity = "";
    for (const u of underEls) u.style.opacity = "";
    if (opts.openingCardEl) opts.openingCardEl.style.opacity = "";
    for (const [id, badgeEl] of oppBadgeEls) {
      if (!badgeEl.isConnected) continue;
      const liveCount = opts.getLiveSeatCount?.(id);
      if (typeof liveCount === "number") {
        badgeEl.textContent = String(liveCount);
      }
    }
  }
}

/** 2 & 3. Play a card: mine lifts & spins into discard with bounce; opponent's flips face up mid-flight. */
export async function animatePlayCard(
  handles: AnimHandles,
  opts: {
    isMe: boolean;
    fromPt: Point;
    toPt: Point;
    width: number;
    faceCardEl: Element | null;
    discardWrapEl: HTMLElement | null;
  }
): Promise<void> {
  if (isReducedMotion()) {
    if (opts.discardWrapEl) {
      await runAnim(opts.discardWrapEl, [{ opacity: 0.4 }, { opacity: 1 }], { duration: 220 }, handles.active);
    }
    return;
  }

  if (opts.isMe) {
    const el = cloneCardVisual(opts.faceCardEl, opts.width);
    handles.overlay.appendChild(el);
    const liftY = opts.fromPt.y - 28;
    await runAnim(
      el,
      [
        { opacity: 1, transform: pos(opts.fromPt.x, opts.fromPt.y, "scale(0.92) rotate(-3deg)") },
        { opacity: 1, transform: pos(opts.fromPt.x, liftY, "scale(1.1) rotate(-8deg)"), offset: 0.24 },
        { opacity: 1, transform: pos(opts.toPt.x, opts.toPt.y - 6, "scale(1.06) rotate(5deg)"), offset: 0.8 },
        { opacity: 1, transform: pos(opts.toPt.x, opts.toPt.y, "scale(0.96) rotate(-1deg)"), offset: 0.92 },
        { opacity: 0, transform: pos(opts.toPt.x, opts.toPt.y, "scale(1) rotate(0deg)") },
      ],
      { duration: 520, easing: "cubic-bezier(0.22, 0.85, 0.25, 1)", fill: "both" },
      handles.active
    );
    el.remove();
    if (opts.discardWrapEl) {
      runAnim(
        opts.discardWrapEl,
        [{ transform: "scale(0.94)" }, { transform: "scale(1.05)" }, { transform: "scale(1)" }],
        { duration: 220, easing: "ease-out" },
        handles.active
      );
    }
    return;
  }

  // Opponent play: card back flips into the public face-up card halfway to the pile
  const backEl = makeCardBackEl(Math.round(opts.width * 0.92));
  const faceEl = cloneCardVisual(opts.faceCardEl, opts.width);
  handles.overlay.appendChild(backEl);
  handles.overlay.appendChild(faceEl);
  const midX = (opts.fromPt.x + opts.toPt.x) / 2;
  const midY = (opts.fromPt.y + opts.toPt.y) / 2 - 26;

  await Promise.all([
    runAnim(
      backEl,
      [
        { opacity: 1, transform: pos(opts.fromPt.x, opts.fromPt.y, "scale(0.65) scaleX(1) rotate(-12deg)") },
        { opacity: 1, transform: pos(midX, midY, "scale(1.02) scaleX(0.02) rotate(0deg)"), offset: 0.48 },
        { opacity: 0, transform: pos(midX, midY, "scale(1.02) scaleX(0) rotate(0deg)"), offset: 0.5 },
        { opacity: 0, transform: pos(opts.toPt.x, opts.toPt.y, "scale(1) scaleX(0)") },
      ],
      { duration: 540, easing: "cubic-bezier(0.22, 0.85, 0.25, 1)", fill: "both" },
      handles.active
    ),
    runAnim(
      faceEl,
      [
        { opacity: 0, transform: pos(opts.fromPt.x, opts.fromPt.y, "scale(0.65) scaleX(0)") },
        { opacity: 0, transform: pos(midX, midY, "scale(1.02) scaleX(0) rotate(0deg)"), offset: 0.48 },
        { opacity: 1, transform: pos(midX, midY, "scale(1.02) scaleX(0.04) rotate(2deg)"), offset: 0.5 },
        { opacity: 1, transform: pos(opts.toPt.x, opts.toPt.y, "scale(1.05) scaleX(1) rotate(-2deg)"), offset: 0.86 },
        { opacity: 0, transform: pos(opts.toPt.x, opts.toPt.y, "scale(1) scaleX(1) rotate(0deg)") },
      ],
      { duration: 540, easing: "cubic-bezier(0.22, 0.85, 0.25, 1)", fill: "both" },
      handles.active
    ),
  ]);
  backEl.remove();
  faceEl.remove();
  if (opts.discardWrapEl) {
    runAnim(
      opts.discardWrapEl,
      [{ transform: "scale(0.95)" }, { transform: "scale(1.05)" }, { transform: "scale(1)" }],
      { duration: 220, easing: "ease-out" },
      handles.active
    );
  }
}

/** 4 & 5. Single draw: mine flies from deck to hand & flips face up; opponent flies face down & ticks badge. */
export async function animateDrawSingle(
  handles: AnimHandles,
  opts: {
    isMe: boolean;
    deckPt: Point;
    toPt: Point;
    width: number;
    faceCardEl?: Element | null;
    opponentBadgeEl?: HTMLElement | null;
  }
): Promise<void> {
  if (isReducedMotion()) {
    if (!opts.isMe && opts.opponentBadgeEl) popBadge(opts.opponentBadgeEl, 1.2, 240, handles.active);
    return;
  }

  const backEl = makeCardBackEl(Math.round(opts.width * 0.85));
  handles.overlay.appendChild(backEl);

  if (opts.isMe && opts.faceCardEl) {
    const faceEl = cloneCardVisual(opts.faceCardEl, Math.round(opts.width * 0.88));
    handles.overlay.appendChild(faceEl);
    const midX = (opts.deckPt.x + opts.toPt.x) / 2;
    const midY = (opts.deckPt.y + opts.toPt.y) / 2 - 24;
    await Promise.all([
      runAnim(
        backEl,
        [
          { opacity: 1, transform: pos(opts.deckPt.x, opts.deckPt.y, "scale(0.92) scaleX(1)") },
          { opacity: 1, transform: pos(midX, midY, "scale(1.04) scaleX(0.02)"), offset: 0.48 },
          { opacity: 0, transform: pos(midX, midY, "scale(1.04) scaleX(0)"), offset: 0.5 },
          { opacity: 0, transform: pos(opts.toPt.x, opts.toPt.y, "scale(1) scaleX(0)") },
        ],
        { duration: 500, easing: "cubic-bezier(0.22, 0.85, 0.25, 1)", fill: "both" },
        handles.active
      ),
      runAnim(
        faceEl,
        [
          { opacity: 0, transform: pos(opts.deckPt.x, opts.deckPt.y, "scale(0.92) scaleX(0)") },
          { opacity: 0, transform: pos(midX, midY, "scale(1.04) scaleX(0)"), offset: 0.48 },
          { opacity: 1, transform: pos(midX, midY, "scale(1.06) scaleX(0.04)"), offset: 0.5 },
          { opacity: 1, transform: pos(opts.toPt.x, opts.toPt.y, "scale(1.02) scaleX(1)"), offset: 0.88 },
          { opacity: 0, transform: pos(opts.toPt.x, opts.toPt.y, "scale(1) scaleX(1)") },
        ],
        { duration: 500, easing: "cubic-bezier(0.22, 0.85, 0.25, 1)", fill: "both" },
        handles.active
      ),
    ]);
    backEl.remove();
    faceEl.remove();
    return;
  }

  await runAnim(
    backEl,
    [
      { opacity: 1, transform: pos(opts.deckPt.x, opts.deckPt.y, "scale(0.88) rotate(-4deg)") },
      { opacity: 1, transform: pos(opts.toPt.x, opts.toPt.y, "scale(0.72) rotate(8deg)"), offset: 0.88 },
      { opacity: 0, transform: pos(opts.toPt.x, opts.toPt.y, "scale(0.6) rotate(10deg)") },
    ],
    { duration: 440, easing: "cubic-bezier(0.22, 0.85, 0.25, 1)", fill: "both" },
    handles.active
  );
  backEl.remove();
  if (opts.opponentBadgeEl) {
    popBadge(opts.opponentBadgeEl, 1.4, 280, handles.active);
  }
}

/** 6. Taking a draw stack: staggered cards with running counter (+1, +2, +3...) + optional bonus card last (<1.5s without bonus even for 20!). */
export async function animatePenaltyStack(
  handles: AnimHandles,
  opts: {
    isMe: boolean;
    deckPt: Point;
    toPt: Point;
    width: number;
    penaltyCount: number;
    includeBonus: boolean;
    opponentBadgeEl?: HTMLElement | null;
  }
): Promise<void> {
  const count = Math.max(1, opts.penaltyCount);

  if (isReducedMotion()) {
    const tag = document.createElement("div");
    tag.className = "fx-running-count";
    tag.textContent = opts.includeBonus ? `+${count} + BONUS` : `+${count}`;
    tag.style.left = `${opts.toPt.x}px`;
    tag.style.top = `${opts.toPt.y - 36}px`;
    handles.overlay.appendChild(tag);
    await runAnim(tag, [{ opacity: 0 }, { opacity: 1, offset: 0.15 }, { opacity: 1, offset: 0.8 }, { opacity: 0 }], { duration: 560 }, handles.active);
    tag.remove();
    return;
  }

  // Smooth & readable while staying comfortably under 1.5s even for 20+ cards:
  // without bonus: penalty phase <= 1240ms + 200ms fade => ~1440ms
  // with bonus:    penalty phase <= 980ms + 150ms pause + 320ms bonus => ~1450ms
  const flyDuration = 340;
  const maxPenaltyBudget = opts.includeBonus ? 980 : 1240;
  const visualCount = Math.min(count, 10);
  const stepMs =
    visualCount > 1
      ? Math.max(32, Math.min(130, Math.floor((maxPenaltyBudget - flyDuration) / (visualCount - 1))))
      : 0;

  // Running count badge (+1, +2, +3 ... +count)
  const counterEl = document.createElement("div");
  counterEl.className = "fx-running-count";
  counterEl.style.left = `${opts.toPt.x}px`;
  counterEl.style.top = `${Math.max(46, opts.toPt.y - 46)}px`;
  counterEl.textContent = "+1";
  handles.overlay.appendChild(counterEl);

  const flights: Promise<void>[] = [];
  for (let i = 0; i < visualCount; i++) {
    const el = makeCardBackEl(Math.round(opts.width * 0.78));
    el.style.opacity = "0";
    handles.overlay.appendChild(el);
    const delay = i * stepMs;
    const spreadX = (i - (visualCount - 1) / 2) * 8;
    const rot = -10 + (i % 5) * 5;
    const displayedN = Math.min(count, Math.round(((i + 1) / visualCount) * count));

    window.setTimeout(() => {
      if (!counterEl.isConnected) return;
      counterEl.textContent = `+${displayedN}`;
      counterEl.animate(
        [{ transform: "translate(-50%, -50%) scale(1.28)" }, { transform: "translate(-50%, -50%) scale(1)" }],
        { duration: 150, easing: "ease-out" }
      );
      if (!opts.isMe && opts.opponentBadgeEl) {
        popBadge(opts.opponentBadgeEl, 1.24, 180, handles.active);
      }
    }, delay + Math.round(flyDuration * 0.55));

    flights.push(
      runAnim(
        el,
        [
          { opacity: 0, transform: pos(opts.deckPt.x, opts.deckPt.y, "scale(0.84)") },
          { opacity: 1, transform: pos(opts.deckPt.x, opts.deckPt.y, "scale(0.92)"), offset: 0.12 },
          { opacity: 1, transform: pos(opts.toPt.x + spreadX, opts.toPt.y, `rotate(${rot}deg) scale(0.82)`), offset: 0.88 },
          { opacity: 0, transform: pos(opts.toPt.x + spreadX, opts.toPt.y, `rotate(${rot}deg) scale(0.75)`) },
        ],
        { duration: flyDuration, delay, easing: "cubic-bezier(0.22, 0.85, 0.25, 1)", fill: "both" },
        handles.active
      ).then(() => el.remove())
    );
  }

  await Promise.all(flights);

  if (opts.includeBonus) {
    // Short dramatic pause before the BONUS card
    await waitMs(150);
    counterEl.textContent = "BONUS!";
    counterEl.classList.add("is-bonus");
    counterEl.animate(
      [
        { transform: "translate(-50%, -50%) scale(0.7)" },
        { transform: "translate(-50%, -50%) scale(1.22)" },
        { transform: "translate(-50%, -50%) scale(1)" },
      ],
      { duration: 240, easing: "cubic-bezier(0.2, 1.3, 0.35, 1)" }
    );

    const bonusEl = makeCardBackEl(Math.round(opts.width * 0.86));
    bonusEl.classList.add("fx-bonus-glow");
    handles.overlay.appendChild(bonusEl);
    await runAnim(
      bonusEl,
      [
        { opacity: 1, transform: pos(opts.deckPt.x, opts.deckPt.y, "scale(0.92) rotate(-6deg)") },
        { opacity: 1, transform: pos(opts.toPt.x, opts.toPt.y, "scale(1.08) rotate(3deg)"), offset: 0.82 },
        { opacity: 0, transform: pos(opts.toPt.x, opts.toPt.y, "scale(1) rotate(0deg)") },
      ],
      { duration: 320, easing: "cubic-bezier(0.22, 0.85, 0.25, 1)", fill: "both" },
      handles.active
    );
    bonusEl.remove();
  }

  await runAnim(counterEl, [{ opacity: 1 }, { opacity: 0 }], { duration: 200 }, handles.active);
  counterEl.remove();
}

/** 8. Skip stamp directly on the skipped player's avatar (or above hand if skipped player is me). */
export async function animateSkipStamp(handles: AnimHandles, targetPt: Point): Promise<void> {
  const el = document.createElement("div");
  el.className = "fx-skip-stamp";
  el.textContent = "SKIP!";
  el.style.left = `${targetPt.x}px`;
  el.style.top = `${targetPt.y}px`;
  handles.overlay.appendChild(el);

  const kfs: Keyframe[] = isReducedMotion()
    ? [{ opacity: 0 }, { opacity: 1, offset: 0.25 }, { opacity: 1, offset: 0.75 }, { opacity: 0 }]
    : [
        { opacity: 0, transform: "translate(-50%, -50%) rotate(-18deg) scale(2.1)" },
        { opacity: 1, transform: "translate(-50%, -50%) rotate(-14deg) scale(0.92)", offset: 0.35 },
        { opacity: 1, transform: "translate(-50%, -50%) rotate(-14deg) scale(1.04)", offset: 0.7 },
        { opacity: 0, transform: "translate(-50%, -50%) rotate(-12deg) scale(1.12)" },
      ];
  await runAnim(el, kfs, { duration: 640, easing: "ease-out" }, handles.active);
  el.remove();
}

/** 9. Wild chosen-color burst ring spreading outward from the discard pile. */
export async function animateWildBurst(handles: AnimHandles, centerPt: Point, color: CardColor): Promise<void> {
  const ring = document.createElement("div");
  ring.className = "fx-wild-burst";
  ring.style.left = `${centerPt.x}px`;
  ring.style.top = `${centerPt.y}px`;
  ring.style.borderColor = COLOR_HEX[color];
  ring.style.background = `radial-gradient(circle, ${COLOR_HEX[color]}66 0%, transparent 70%)`;
  handles.overlay.appendChild(ring);

  const kfs: Keyframe[] = isReducedMotion()
    ? [{ opacity: 0 }, { opacity: 0.85, offset: 0.3 }, { opacity: 0 }]
    : [
        { opacity: 0.92, transform: "translate(-50%, -50%) scale(0.3)" },
        { opacity: 0.55, transform: "translate(-50%, -50%) scale(1.7)", offset: 0.55 },
        { opacity: 0, transform: "translate(-50%, -50%) scale(2.6)" },
      ];
  await runAnim(ring, kfs, { duration: 540, easing: "cubic-bezier(0.2, 0.85, 0.25, 1)" }, handles.active);
  ring.remove();
}

/** 10. Big pop-up banner text (UNO!, CAUGHT!, #1 WINNER!) & finisher confetti burst. */
export async function animatePopupText(
  handles: AnimHandles,
  text: string,
  tone: "uno" | "catch" | "win",
  duration = 1050
): Promise<void> {
  const el = document.createElement("div");
  el.className = `fx-popup-text tone-${tone}`;
  el.textContent = text;
  handles.overlay.appendChild(el);

  const kfs: Keyframe[] = isReducedMotion()
    ? [{ opacity: 0 }, { opacity: 1, offset: 0.2 }, { opacity: 1, offset: 0.8 }, { opacity: 0 }]
    : [
        { opacity: 0, transform: "translate(-50%, -50%) scale(0.45)" },
        { opacity: 1, transform: "translate(-50%, -50%) scale(1.16)", offset: 0.24 },
        { opacity: 1, transform: "translate(-50%, -50%) scale(1)", offset: 0.38 },
        { opacity: 1, transform: "translate(-50%, -50%) scale(1.02)", offset: 0.8 },
        { opacity: 0, transform: "translate(-50%, -58%) scale(1.1)" },
      ];
  await runAnim(el, kfs, { duration, easing: "cubic-bezier(0.2, 1.15, 0.3, 1)" }, handles.active);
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
    piece.style.left = `${vw * 0.15 + Math.random() * vw * 0.7}px`;
    piece.style.top = "-18px";
    handles.overlay.appendChild(piece);
    const drift = (Math.random() - 0.5) * 200;
    const rot = (Math.random() > 0.5 ? 1 : -1) * (360 + Math.random() * 360);
    const duration = 1200 + Math.random() * 750;
    const delay = Math.random() * 260;
    runAnim(
      piece,
      [
        { opacity: 1, transform: `translate3d(0, 0, 0) rotate(0deg)` },
        { opacity: 1, transform: `translate3d(${drift * 0.6}px, ${vh * 0.55}px, 0) rotate(${rot * 0.5}deg)`, offset: 0.6 },
        { opacity: 0, transform: `translate3d(${drift}px, ${vh + 40}px, 0) rotate(${rot}deg)` },
      ],
      { duration, delay, easing: "cubic-bezier(0.2, 0.6, 0.4, 1)", fill: "both" },
      handles.active
    ).then(() => piece.remove());
  }
}

/** 11. Reshuffle: cards sweep from discard pile back into the draw deck. */
export async function animateReshuffle(
  handles: AnimHandles,
  discardPt: Point,
  deckPt: Point,
  width: number
): Promise<void> {
  if (isReducedMotion()) return;
  const flights: Promise<void>[] = [];
  for (let i = 0; i < 5; i++) {
    const el = makeCardBackEl(Math.round(width * 0.85));
    handles.overlay.appendChild(el);
    const arcY = -28 - (i % 2) * 14;
    const midX = (discardPt.x + deckPt.x) / 2;
    const midY = (discardPt.y + deckPt.y) / 2 + arcY;
    flights.push(
      runAnim(
        el,
        [
          { opacity: 0.95, transform: pos(discardPt.x, discardPt.y, `rotate(${-6 + i * 3}deg) scale(0.9)`) },
          { opacity: 1, transform: pos(midX, midY, `rotate(${-18 + i * 6}deg) scale(0.95)`), offset: 0.5 },
          { opacity: 0, transform: pos(deckPt.x, deckPt.y, "rotate(0deg) scale(0.88)") },
        ],
        { duration: 480, delay: i * 80, easing: "cubic-bezier(0.22, 0.85, 0.25, 1)", fill: "both" },
        handles.active
      ).then(() => el.remove())
    );
  }
  await Promise.all(flights);
}
