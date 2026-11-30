/**
 * debug.ts — Hidden Debug Panel & Latency Telemetry.
 *
 * Requirements:
 * • Toggle with 3-finger tap or ?debug=1 in URL query string.
 * • Real-time telemetry:
 *   - tap-to-ring time (ms)
 *   - estimated tap-to-sound latency (AudioContext outputLatency + baseLatency + scheduling delay)
 *   - frame time (ms) & FPS
 *   - live ring count (active in pool)
 *   - live voice count (active Web Audio voices)
 * • Export button to download the last 100 measurements as a JSON file.
 * • Integration with local analytics (display stats & export CSV button).
 */

import { getLiveVoiceCount, getAudioLatencies } from "./audio.js";
import type { PingResult } from "./audio.js";
import { getLiveRingCount, getPerformanceState } from "./renderer.js";
import { getCurrentSession, downloadAnalyticsCSV } from "./analytics.js";

export interface LatencyMeasurement {
  id: number;
  timestampMs: number;
  tapToRingMs: number;
  tapToSoundMs: number;
  schedulingDelayMs: number;
  baseLatencyMs: number;
  outputLatencyMs: number;
  frameTimeMs: number;
  liveRingCount: number;
  liveVoiceCount: number;
}

const MAX_MEASUREMENTS = 100;
const measurementBuffer: LatencyMeasurement[] = [];
let measurementSeq = 0;

let isVisible = false;
let panelEl: HTMLElement | null = null;
let updateTimer: number | null = null;

// Latest instantaneous readings
let lastTapToRingMs = 0;
let lastTapToSoundMs = 0;
let lastSchedulingDelayMs = 0;
let lastBaseLatencyMs = 0;
let lastOutputLatencyMs = 0;

// ─── Public API ───────────────────────────────────────────────────────────────

/**
 * Initializes the debug subsystem and inspects URL query params (?debug=1).
 */
export function initDebug(): void {
  createDebugDOM();

  // Check URL param ?debug=1
  if (typeof window !== "undefined") {
    const params = new URLSearchParams(window.location.search);
    if (params.get("debug") === "1") {
      setDebugVisibility(true);
    }
  }
}

/**
 * Toggle the visibility of the hidden debug panel.
 */
export function toggleDebugPanel(forceState?: boolean): boolean {
  const next = forceState !== undefined ? forceState : !isVisible;
  setDebugVisibility(next);
  return isVisible;
}

export function isDebugVisible(): boolean {
  return isVisible;
}

/**
 * Record a tap event measurement for the telemetry ring buffer.
 *
 * @param tapTimestampMs The timestamp when the pointer event fired.
 * @param pingResult     The audio scheduling and latency metadata from playPing().
 */
export function recordTapTelemetry(
  tapTimestampMs: number,
  pingResult: PingResult | null,
): void {
  const now = performance.now();
  const tapToRingMs = Math.round((now - tapTimestampMs) * 100) / 100;

  let schedulingDelayMs = 0;
  let baseLatencyMs = 0;
  let outputLatencyMs = 0;

  if (pingResult) {
    schedulingDelayMs = pingResult.schedulingDelayMs;
    baseLatencyMs = pingResult.baseLatencyMs;
    outputLatencyMs = pingResult.outputLatencyMs;
  } else {
    const latencies = getAudioLatencies();
    baseLatencyMs = latencies.baseLatencyMs;
    outputLatencyMs = latencies.outputLatencyMs;
  }

  // Total estimated tap-to-sound latency in ms
  const jsDispatchDelay = Math.max(0, now - tapTimestampMs);
  const tapToSoundMs =
    Math.round((jsDispatchDelay + schedulingDelayMs + baseLatencyMs + outputLatencyMs) * 10) / 10;

  lastTapToRingMs = tapToRingMs;
  lastTapToSoundMs = tapToSoundMs;
  lastSchedulingDelayMs = schedulingDelayMs;
  lastBaseLatencyMs = baseLatencyMs;
  lastOutputLatencyMs = outputLatencyMs;

  const perf = getPerformanceState();
  const sample: LatencyMeasurement = {
    id: ++measurementSeq,
    timestampMs: Math.round(now),
    tapToRingMs,
    tapToSoundMs,
    schedulingDelayMs,
    baseLatencyMs,
    outputLatencyMs,
    frameTimeMs: perf.frameTimeMs,
    liveRingCount: getLiveRingCount(),
    liveVoiceCount: getLiveVoiceCount(),
  };

  measurementBuffer.push(sample);
  if (measurementBuffer.length > MAX_MEASUREMENTS) {
    measurementBuffer.shift();
  }

  if (isVisible) {
    updatePanelContent();
  }
}

/**
 * Export the last 100 measurements as a structured JSON file download.
 */
export function exportMeasurementsJSON(): void {
  const payload = {
    appName: "Ripple",
    exportedAtIso: new Date().toISOString(),
    totalSamples: measurementBuffer.length,
    hardwareInfo: {
      devicePixelRatio: window.devicePixelRatio || 1,
      userAgent: navigator.userAgent,
      screenWidth: window.innerWidth,
      screenHeight: window.innerHeight,
    },
    audioLatencies: getAudioLatencies(),
    analyticsSummary: getCurrentSession(),
    measurements: measurementBuffer,
  };

  const jsonStr = JSON.stringify(payload, null, 2);
  const blob = new Blob([jsonStr], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `ripple_measurements_last${measurementBuffer.length}_${new Date()
    .toISOString()
    .slice(0, 19)
    .replace(/:/g, "-")}.json`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

// ─── DOM & UI Overlay ─────────────────────────────────────────────────────────

function setDebugVisibility(visible: boolean): void {
  isVisible = visible;
  if (!panelEl) return;

  panelEl.style.display = isVisible ? "block" : "none";

  if (isVisible) {
    updatePanelContent();
    if (updateTimer === null) {
      updateTimer = window.setInterval(updatePanelContent, 200);
    }
  } else {
    if (updateTimer !== null) {
      clearInterval(updateTimer);
      updateTimer = null;
    }
  }
}

function createDebugDOM(): void {
  if (document.getElementById("debug-panel")) return;

  const panel = document.createElement("div");
  panel.id = "debug-panel";
  panel.setAttribute("aria-label", "Ripple Telemetry Debug Panel");

  // Style cleanly with monospace dark glassmorphism
  Object.assign(panel.style, {
    position: "fixed",
    top: "14px",
    left: "14px",
    width: "320px",
    maxWidth: "calc(100vw - 28px)",
    background: "rgba(10, 10, 14, 0.88)",
    backdropFilter: "blur(12px)",
    WebkitBackdropFilter: "blur(12px)",
    border: "1px solid rgba(255, 255, 255, 0.15)",
    borderRadius: "14px",
    padding: "16px",
    color: "#e2e8f0",
    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", monospace',
    fontSize: "12px",
    lineHeight: "1.5",
    zIndex: "9999",
    boxShadow: "0 10px 30px rgba(0,0,0,0.65)",
    display: "none",
    userSelect: "text",
    WebkitUserSelect: "text",
  });

  // Stop pointer events from bubbling to canvas underneath
  panel.addEventListener("pointerdown", (e) => e.stopPropagation());
  panel.addEventListener("pointerup", (e) => e.stopPropagation());
  panel.addEventListener("click", (e) => e.stopPropagation());

  panel.innerHTML = `
    <div style="display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid rgba(255,255,255,0.1); padding-bottom: 8px; margin-bottom: 12px;">
      <div style="font-weight: 600; font-size: 13px; color: #a5e3ff; display: flex; align-items: center; gap: 6px;">
        <span>🛠️</span> <span>Ripple Telemetry</span>
      </div>
      <button id="debug-close-btn" style="background: none; border: none; color: rgba(255,255,255,0.6); font-size: 16px; cursor: pointer; padding: 2px 6px;">✕</button>
    </div>

    <div style="margin-bottom: 10px; font-size: 10px; color: rgba(255,255,255,0.45);">
      Toggle: 3-finger tap, key \` (backtick), or ?debug=1
    </div>

    <!-- Live Telemetry Section -->
    <div style="display: flex; flex-direction: column; gap: 8px; margin-bottom: 14px;">
      <div style="display: flex; justify-content: space-between;">
        <span style="color: rgba(255,255,255,0.6);">Tap-to-Ring Time:</span>
        <span id="dbg-tap-ring" style="font-weight: 600; color: #67e8f9;">-- ms</span>
      </div>

      <div>
        <div style="display: flex; justify-content: space-between;">
          <span style="color: rgba(255,255,255,0.6);">Est. Tap-to-Sound:</span>
          <span id="dbg-tap-sound" style="font-weight: 600; color: #f472b6;">-- ms</span>
        </div>
        <div id="dbg-sound-breakdown" style="font-size: 10px; color: rgba(255,255,255,0.4); text-align: right; margin-top: 2px;">
          sched: 0ms | base: 0ms | out: 0ms
        </div>
      </div>

      <div style="display: flex; justify-content: space-between;">
        <span style="color: rgba(255,255,255,0.6);">Frame Time:</span>
        <span id="dbg-frame-time" style="font-weight: 600; color: #4ade80;">-- ms</span>
      </div>

      <div style="display: flex; justify-content: space-between;">
        <span style="color: rgba(255,255,255,0.6);">Live Rings:</span>
        <span id="dbg-live-rings" style="font-weight: 600; color: #facc15;">0 / 150</span>
      </div>

      <div style="display: flex; justify-content: space-between;">
        <span style="color: rgba(255,255,255,0.6);">Live Voices:</span>
        <span id="dbg-live-voices" style="font-weight: 600; color: #c084fc;">0 / 24</span>
      </div>
    </div>

    <!-- Local Analytics Section -->
    <div style="border-top: 1px solid rgba(255,255,255,0.1); padding-top: 10px; margin-bottom: 14px;">
      <div style="font-weight: 600; font-size: 11px; color: #94a3b8; margin-bottom: 6px;">LOCAL ANALYTICS (NO COOKIES / PRIVACY-FIRST)</div>
      <div style="display: flex; flex-direction: column; gap: 4px; font-size: 11px;">
        <div style="display: flex; justify-content: space-between;">
          <span style="color: rgba(255,255,255,0.5);">First tap:</span>
          <span id="dbg-first-tap" style="color: #e2e8f0;">--</span>
        </div>
        <div style="display: flex; justify-content: space-between;">
          <span style="color: rgba(255,255,255,0.5);">Taps in first 30s:</span>
          <span id="dbg-taps-30s" style="color: #e2e8f0;">0</span>
        </div>
        <div style="display: flex; justify-content: space-between;">
          <span style="color: rgba(255,255,255,0.5);">Session length:</span>
          <span id="dbg-session-len" style="color: #e2e8f0;">0s</span>
        </div>
        <div style="display: flex; justify-content: space-between;">
          <span style="color: rgba(255,255,255,0.5);">Reached 2 min:</span>
          <span id="dbg-reached-2m" style="color: #e2e8f0;">false</span>
        </div>
      </div>
    </div>

    <!-- Action Buttons -->
    <div style="display: flex; flex-direction: column; gap: 8px;">
      <button id="dbg-btn-export-json" style="
        background: rgba(30, 41, 59, 0.85);
        border: 1px solid rgba(255,255,255,0.18);
        border-radius: 8px;
        padding: 7px 10px;
        color: #f8fafc;
        font-family: inherit;
        font-size: 11px;
        font-weight: 500;
        cursor: pointer;
        transition: all 0.15s ease;
      ">📥 Export Last 100 Measurements (JSON)</button>

      <button id="dbg-btn-export-csv" style="
        background: rgba(30, 41, 59, 0.85);
        border: 1px solid rgba(255,255,255,0.18);
        border-radius: 8px;
        padding: 7px 10px;
        color: #f8fafc;
        font-family: inherit;
        font-size: 11px;
        font-weight: 500;
        cursor: pointer;
        transition: all 0.15s ease;
      ">📊 Download Analytics Log (CSV)</button>
    </div>
  `;

  document.body.appendChild(panel);
  panelEl = panel;

  // Wire buttons
  document.getElementById("debug-close-btn")?.addEventListener("click", () => {
    setDebugVisibility(false);
  });

  document.getElementById("dbg-btn-export-json")?.addEventListener("click", () => {
    exportMeasurementsJSON();
  });

  document.getElementById("dbg-btn-export-csv")?.addEventListener("click", () => {
    downloadAnalyticsCSV();
  });
}

function updatePanelContent(): void {
  if (!panelEl) return;

  const perf = getPerformanceState();
  const liveRings = getLiveRingCount();
  const liveVoices = getLiveVoiceCount();
  const analytics = getCurrentSession();

  const elTapRing = document.getElementById("dbg-tap-ring");
  const elTapSound = document.getElementById("dbg-tap-sound");
  const elSoundBreakdown = document.getElementById("dbg-sound-breakdown");
  const elFrameTime = document.getElementById("dbg-frame-time");
  const elLiveRings = document.getElementById("dbg-live-rings");
  const elLiveVoices = document.getElementById("dbg-live-voices");

  const elFirstTap = document.getElementById("dbg-first-tap");
  const elTaps30s = document.getElementById("dbg-taps-30s");
  const elSessionLen = document.getElementById("dbg-session-len");
  const elReached2m = document.getElementById("dbg-reached-2m");

  if (elTapRing) {
    elTapRing.textContent = lastTapToRingMs > 0 ? `${lastTapToRingMs.toFixed(2)} ms` : "-- ms";
  }

  if (elTapSound) {
    elTapSound.textContent = lastTapToSoundMs > 0 ? `${lastTapToSoundMs.toFixed(1)} ms` : "-- ms";
  }

  if (elSoundBreakdown) {
    elSoundBreakdown.textContent = `sched: ${lastSchedulingDelayMs.toFixed(1)}ms | base: ${lastBaseLatencyMs.toFixed(1)}ms | out: ${lastOutputLatencyMs.toFixed(1)}ms`;
  }

  if (elFrameTime) {
    const fps = Math.min(60, Math.round(1000 / Math.max(1, perf.frameTimeMs)));
    elFrameTime.textContent = `${perf.frameTimeMs.toFixed(1)} ms (${fps} FPS)`;
  }

  if (elLiveRings) {
    elLiveRings.textContent = `${liveRings} / 150`;
  }

  if (elLiveVoices) {
    elLiveVoices.textContent = `${liveVoices} / 24`;
  }

  if (elFirstTap) {
    elFirstTap.textContent =
      analytics.first_tap_ms !== null ? `${analytics.first_tap_ms} ms` : "No taps yet";
  }

  if (elTaps30s) {
    elTaps30s.textContent = `${analytics.taps_in_first_30s}`;
  }

  if (elSessionLen) {
    const mins = Math.floor(analytics.session_length_s / 60);
    const secs = analytics.session_length_s % 60;
    elSessionLen.textContent = `${mins}m ${secs}s`;
  }

  if (elReached2m) {
    elReached2m.textContent = analytics.reached_2_minutes ? "true ✅" : "false ⏳";
    elReached2m.style.color = analytics.reached_2_minutes ? "#4ade80" : "#e2e8f0";
  }
}
