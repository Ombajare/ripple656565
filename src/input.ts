/**
 * input.ts — Pointer Events handler.
 *
 * Uses the Pointer Events API so the same code handles mouse, touch, and
 * stylus. Scroll, zoom, and text-selection are all suppressed.
 *
 * Speed tracking: a small ring buffer of recent pointermove samples per pointer
 * is maintained so that drag speed (px/ms) at the moment of a tap is available
 * to the caller. A still click/tap reports speed ≈ 0.
 *
 * Multi-touch: detects 3-finger taps to toggle the hidden debug panel.
 */

/** Canvas coordinates are in physical pixels (CSS pixels × devicePixelRatio). */
export type TapCallback = (
  x: number,
  y: number,
  speed: number,
  tapTimestampMs: number,
) => void;

export type ActivityCallback = () => void;
export type ThreeFingerTapCallback = () => void;

// ─── Speed tracker ────────────────────────────────────────────────────────────

interface Sample {
  x: number;
  y: number;
  t: number;
}

const SAMPLE_WINDOW_MS = 80;
const moveHistory = new Map<number, Sample[]>();

function recordMove(id: number, x: number, y: number): void {
  let buf = moveHistory.get(id);
  if (!buf) {
    buf = [];
    moveHistory.set(id, buf);
  }
  buf.push({ x, y, t: performance.now() });
  if (buf.length > 8) buf.splice(0, buf.length - 8);
}

function computeSpeed(id: number): number {
  const buf = moveHistory.get(id);
  if (!buf || buf.length < 2) return 0;

  const now = performance.now();
  const recent = buf.filter((s) => now - s.t < SAMPLE_WINDOW_MS);
  if (recent.length < 2) return 0;

  const first = recent[0]!;
  const last = recent[recent.length - 1]!;
  const dx = last.x - first.x;
  const dy = last.y - first.y;
  const dt = last.t - first.t;
  return dt > 0 ? Math.sqrt(dx * dx + dy * dy) / dt : 0;
}

// ─── Public API ───────────────────────────────────────────────────────────────

/**
 * Attach all input listeners to the canvas element.
 *
 * Returns a cleanup function that removes all listeners.
 */
export function attachInput(
  canvas: HTMLCanvasElement,
  onTap: TapCallback,
  onActivity?: ActivityCallback,
  onThreeFingerTap?: ThreeFingerTapCallback,
): () => void {
  const dpr = (): number => window.devicePixelRatio || 1;
  const activePointers = new Set<number>();

  function toCssPx(e: PointerEvent): { x: number; y: number } {
    const rect = canvas.getBoundingClientRect();
    return {
      x: (e.clientX - rect.left) * dpr(),
      y: (e.clientY - rect.top) * dpr(),
    };
  }

  function handlePointerDown(e: PointerEvent): void {
    e.preventDefault();
    canvas.setPointerCapture(e.pointerId);

    activePointers.add(e.pointerId);

    // 3-finger tap check via concurrent active pointers
    if (activePointers.size === 3) {
      onThreeFingerTap?.();
    }

    const { x, y } = toCssPx(e);
    const speed = computeSpeed(e.pointerId);
    moveHistory.delete(e.pointerId);

    onActivity?.();
    onTap(x, y, speed, performance.now());
  }

  function handlePointerMove(e: PointerEvent): void {
    const { x, y } = toCssPx(e);
    recordMove(e.pointerId, x, y);
    onActivity?.();
  }

  function handlePointerUp(e: PointerEvent): void {
    activePointers.delete(e.pointerId);
    moveHistory.delete(e.pointerId);
    onActivity?.();
  }

  function handleTouchStart(e: TouchEvent): void {
    e.preventDefault();
    // Native multi-touch gesture detection
    if (e.touches && e.touches.length === 3) {
      onThreeFingerTap?.();
    }
  }

  function handleKeyDown(e: KeyboardEvent): void {
    // Desktop convenience shortcut: Backquote (`) or Shift+D toggles debug
    if (e.code === "Backquote" || (e.shiftKey && e.code === "KeyD")) {
      onThreeFingerTap?.();
    }
  }

  function handleContextMenu(e: Event): void {
    e.preventDefault();
  }

  function absorbPassive(e: Event): void {
    e.preventDefault();
  }

  canvas.addEventListener("pointerdown", handlePointerDown);
  canvas.addEventListener("pointermove", handlePointerMove);
  canvas.addEventListener("pointerup", handlePointerUp);
  canvas.addEventListener("pointercancel", handlePointerUp);
  canvas.addEventListener("contextmenu", handleContextMenu);

  window.addEventListener("touchstart", handleTouchStart, { passive: false });
  window.addEventListener("wheel", absorbPassive, { passive: false });
  window.addEventListener("touchmove", absorbPassive, { passive: false });
  window.addEventListener("keydown", handleKeyDown);

  return function cleanup(): void {
    canvas.removeEventListener("pointerdown", handlePointerDown);
    canvas.removeEventListener("pointermove", handlePointerMove);
    canvas.removeEventListener("pointerup", handlePointerUp);
    canvas.removeEventListener("pointercancel", handlePointerUp);
    canvas.removeEventListener("contextmenu", handleContextMenu);
    window.removeEventListener("touchstart", handleTouchStart);
    window.removeEventListener("wheel", absorbPassive);
    window.removeEventListener("touchmove", absorbPassive);
    window.removeEventListener("keydown", handleKeyDown);
    moveHistory.clear();
    activePointers.clear();
  };
}
