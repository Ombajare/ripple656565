/**
 * main.ts — Application entry point.
 *
 * Coordinates subsystems:
 * • Visual render loop with additive blending, fireflies, and interference shimmers.
 * • Pointer input with drag-speed tracking, 3-finger debug toggle, and idle activity reporting.
 * • Web Audio API synthesis engine with 70 BPM magnetic grid & interference fifths.
 * • Real-time telemetry debug panel (tap-to-ring, tap-to-sound, frame time, live counts).
 * • Privacy-first local session analytics (localStorage + memory).
 * • Feel Test mode (?test=1) with hidden 2-minute timer and observer feedback form.
 * • First-run sound notice ("Tap anywhere. Sound on.") dismissed on first tap.
 * • Offline PWA service worker registration.
 * • Settings HUD for magnetic timing, motion modes, scales, and debug panel.
 */

import {
  initRenderer,
  spawnRing,
  startLoop,
  reportUserInput,
  setMotionPreference,
  getMotionPreference,
  getPerformanceState,
} from "./renderer.js";
import type { MotionPreference } from "./renderer.js";
import { attachInput } from "./input.js";
import {
  initAudio,
  playPing,
  toggleMagneticTiming,
  isMagneticTimingEnabled,
  setScale,
  getActiveScaleId,
} from "./audio.js";
import { SCALES } from "./scales.js";
import { CONFIG } from "./config.js";
import { recordTap, downloadAnalyticsCSV, getCurrentSession } from "./analytics.js";
import {
  initDebug,
  toggleDebugPanel,
  recordTapTelemetry,
  exportMeasurementsJSON,
} from "./debug.js";
import {
  initFeelTest,
  recordFeelTestTap,
  downloadFeelTestCSV,
  showObservationForm,
} from "./feelTest.js";

function main(): void {
  const canvas = document.getElementById("canvas") as HTMLCanvasElement | null;
  if (!canvas) throw new Error("Missing #canvas element");

  // ── 1. Initialise subsystems ──────────────────────────────────────────────
  initRenderer(canvas, (rx: number, ry: number) => {
    // Automatic idle ripple audio ping (quiet)
    playPing(rx, ry, canvas.width, canvas.height, 0, CONFIG.idle.autoRippleVolumeFactor);
  });

  initAudio();
  initDebug();
  initFeelTest();
  registerServiceWorker();

  let hasTappedFirst = false;

  // ── 2. Wire pointer input ─────────────────────────────────────────────────
  const detachInput = attachInput(
    canvas,
    (x: number, y: number, speed: number, tapTimestampMs: number) => {
      reportUserInput();

      // Dismiss first-run sound notice on the first tap
      if (!hasTappedFirst) {
        hasTappedFirst = true;
        dismissFirstRunNotice();
      }

      // Log local privacy-first tap analytics & Feel Test tracking
      recordTap();
      recordFeelTestTap();

      // Trigger audio note (quantized if magnetic timing is active)
      const ping = playPing(x, y, canvas.width, canvas.height, speed);

      // Visual spawn is synchronous for instant feedback
      spawnRing(x, y, ping ? ping.freq : undefined);

      // Record latency telemetry for debug panel & export buffer
      recordTapTelemetry(tapTimestampMs, ping);
    },
    () => {
      reportUserInput();
    },
    () => {
      // 3-finger tap or keyboard shortcut triggers hidden debug panel
      toggleDebugPanel();
    },
  );

  // ── 3. Start render loop ──────────────────────────────────────────────────
  const stopLoop = startLoop();

  // ── 4. Wire settings HUD ──────────────────────────────────────────────────
  setupHUD();

  // ── 5. Expose Global Utilities for Console / Script Access ────────────────
  if (typeof window !== "undefined") {
    const win = window as unknown as Record<string, unknown>;
    win.toggleDebugPanel = toggleDebugPanel;
    win.downloadAnalyticsCSV = downloadAnalyticsCSV;
    win.exportMeasurementsJSON = exportMeasurementsJSON;
    win.getRippleAnalytics = getCurrentSession;
    win.downloadFeelTestCSV = downloadFeelTestCSV;
    win.showObservationForm = showObservationForm;
  }

  // ── 6. HMR Cleanup ────────────────────────────────────────────────────────
  const hot = (import.meta as unknown as Record<string, unknown>).hot as
    | { dispose: (fn: () => void) => void }
    | undefined;
  if (hot) {
    hot.dispose(() => {
      stopLoop();
      detachInput();
    });
  }
}

function dismissFirstRunNotice(): void {
  const notice = document.getElementById("first-run-notice");
  if (notice) {
    notice.classList.add("hidden");
    window.setTimeout(() => {
      notice.remove();
    }, 500);
  }
}

function registerServiceWorker(): void {
  if (
    typeof window !== "undefined" &&
    "serviceWorker" in navigator &&
    (window.location.protocol === "https:" || window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1")
  ) {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("/sw.js").catch(() => {});
    });
  }
}

function setupHUD(): void {
  const hud = document.getElementById("hud");
  if (!hud) return;

  // Prevent canvas taps underneath the HUD
  hud.addEventListener("pointerdown", (e) => e.stopPropagation());
  hud.addEventListener("pointerup", (e) => e.stopPropagation());
  hud.addEventListener("click", (e) => e.stopPropagation());

  // ── Magnetic Timing Toggle ────────────────────────────────────────────────
  const btnMagnetic = document.getElementById("btn-magnetic");
  const labelMagnetic = document.getElementById("label-magnetic");

  if (btnMagnetic && labelMagnetic) {
    const updateMagneticUI = (active: boolean) => {
      btnMagnetic.classList.toggle("active", active);
      labelMagnetic.textContent = `Grid: ${active ? "ON" : "OFF"}`;
    };
    updateMagneticUI(isMagneticTimingEnabled());

    btnMagnetic.addEventListener("click", () => {
      const active = toggleMagneticTiming();
      updateMagneticUI(active);
    });
  }

  // ── Motion Preference Cycle (Auto → Reduced → Standard) ───────────────────
  const btnMotion = document.getElementById("btn-motion");
  const labelMotion = document.getElementById("label-motion");
  const motionModes: MotionPreference[] = ["auto", "reduced", "standard"];

  if (btnMotion && labelMotion) {
    const updateMotionUI = () => {
      const current = getMotionPreference();
      const label =
        current === "auto" ? "Motion: Auto" : current === "reduced" ? "Motion: Reduced" : "Motion: Full";
      labelMotion.textContent = label;
      btnMotion.classList.toggle("active", current === "reduced");
    };
    updateMotionUI();

    btnMotion.addEventListener("click", () => {
      const current = getMotionPreference();
      const nextIdx = (motionModes.indexOf(current) + 1) % motionModes.length;
      setMotionPreference(motionModes[nextIdx]!);
      updateMotionUI();
    });
  }

  // ── Musical Scale Switcher ────────────────────────────────────────────────
  const btnScale = document.getElementById("btn-scale");
  const labelScale = document.getElementById("label-scale");

  if (btnScale && labelScale) {
    const updateScaleUI = () => {
      const currentId = getActiveScaleId();
      const current = SCALES.find((s) => s.id === currentId) ?? SCALES[0]!;
      labelScale.textContent = current.name;
    };
    updateScaleUI();

    btnScale.addEventListener("click", () => {
      const currentId = getActiveScaleId();
      const currentIdx = SCALES.findIndex((s) => s.id === currentId);
      const nextScale = SCALES[(currentIdx + 1) % SCALES.length]!;
      setScale(nextScale.id);
      updateScaleUI();
    });
  }

  // ── Hidden Debug Panel Button in HUD ──────────────────────────────────────
  const btnDebug = document.getElementById("btn-debug");
  if (btnDebug) {
    btnDebug.addEventListener("click", () => {
      toggleDebugPanel();
    });
  }

  // ── Adaptive Performance HUD Indicator ────────────────────────────────────
  const indicatorPerf = document.getElementById("indicator-perf");
  const labelPerf = document.getElementById("label-perf");

  if (indicatorPerf && labelPerf) {
    window.setInterval(() => {
      const { isLowDetail, frameTimeMs } = getPerformanceState();
      indicatorPerf.classList.toggle("low", isLowDetail);
      if (isLowDetail) {
        labelPerf.textContent = "Eco Mode";
      } else {
        const fps = Math.min(60, Math.round(1000 / Math.max(1, frameTimeMs)));
        labelPerf.textContent = `${fps} fps`;
      }
    }, 500);
  }
}

main();
