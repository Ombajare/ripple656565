/**
 * feelTest.ts — 10-person Feel Test mode (?test=1).
 *
 * Requirements:
 * • Activated via ?test=1 in URL query string.
 * • Hidden 2-minute timer: tracks whether the person keeps playing past 2 minutes
 *   without any prompt.
 * • Shows an observation form at the end for the tester/observer to log:
 *   - "smiled / said one more / neither"
 *   - optional qualitative notes
 *   - whether they played past 2 minutes
 * • Saves locally in memory & localStorage (wrapped in try/catch).
 * • Client-side CSV export function.
 */

import { getCurrentSession } from "./analytics.js";

export interface FeelTestObservation {
  id: string;
  testerId: string;
  timestampIso: string;
  sessionDurationSec: number;
  firstTapMs: number | null;
  tapsInFirst30s: number;
  totalTaps: number;
  playedPast2Min: boolean;
  tapsPast2Min: number;
  reaction: "smiled" | "said one more" | "neither" | "";
  notes: string;
}

const STORAGE_KEY = "ripple_feel_test_records_v1";

let isTestModeActive = false;
let sessionStartPerf = performance.now();
const tapTimestamps: number[] = [];

let pastTwoMinutesReached = false;
let playedPastTwoMinutes = false;
let tapsAfterTwoMinutes = 0;

let testHistory: FeelTestObservation[] = [];
let formContainerEl: HTMLElement | null = null;
let promptBtnEl: HTMLElement | null = null;

// Initialise storage
loadHistory();

// ─── Public API ───────────────────────────────────────────────────────────────

/**
 * Initializes Feel Test mode if ?test=1 is present in the URL.
 */
export function initFeelTest(): void {
  if (typeof window === "undefined") return;

  const params = new URLSearchParams(window.location.search);
  isTestModeActive = params.get("test") === "1";

  if (!isTestModeActive) return;

  sessionStartPerf = performance.now();

  // Hidden 2-minute timer (120,000 ms)
  window.setTimeout(() => {
    pastTwoMinutesReached = true;
    onTwoMinutesElapsed();
  }, 120_000);

  // Keyboard shortcut to manually trigger test form: Shift + T
  window.addEventListener("keydown", (e) => {
    if (e.shiftKey && e.code === "KeyT") {
      showObservationForm();
    }
  });
}

export function isFeelTestMode(): boolean {
  return isTestModeActive;
}

/**
 * Record a user tap within feel test tracking.
 */
export function recordFeelTestTap(): void {
  if (!isTestModeActive) return;

  const now = performance.now();
  tapTimestamps.push(now);

  const elapsedSec = (now - sessionStartPerf) / 1000;
  if (elapsedSec > 120) {
    playedPastTwoMinutes = true;
    tapsAfterTwoMinutes++;
  }
}

/**
 * Exports all feel test observations as a formatted CSV file.
 */
export function downloadFeelTestCSV(): void {
  loadHistory();

  const headers = [
    "tester_id",
    "timestamp_iso",
    "session_duration_sec",
    "first_tap_ms",
    "taps_in_first_30s",
    "total_taps",
    "played_past_2_min",
    "taps_past_2_min",
    "reaction",
    "notes",
  ];

  const rows = testHistory.map((r) => [
    escapeCsv(r.testerId),
    r.timestampIso,
    r.sessionDurationSec,
    r.firstTapMs !== null ? r.firstTapMs : "",
    r.tapsInFirst30s,
    r.totalTaps,
    r.playedPast2Min ? "true" : "false",
    r.tapsPast2Min,
    escapeCsv(r.reaction),
    escapeCsv(r.notes),
  ]);

  const csvLines = [headers.join(","), ...rows.map((r) => r.join(","))];
  const csvContent = csvLines.join("\r\n");

  const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `ripple_feel_test_results_${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

// ─── Hidden Timer & Observation Form ──────────────────────────────────────────

function onTwoMinutesElapsed(): void {
  // If the user tapped after 2m or is currently active, mark as true
  if (tapsAfterTwoMinutes > 0) {
    playedPastTwoMinutes = true;
  }

  // Show a discreet button at bottom-right for the tester/observer
  createPromptButton();
}

function createPromptButton(): void {
  if (promptBtnEl || document.getElementById("feeltest-btn")) return;

  const btn = document.createElement("button");
  btn.id = "feeltest-btn";
  btn.innerHTML = `<span>📋</span> <span>Complete Feel Test</span>`;

  Object.assign(btn.style, {
    position: "fixed",
    bottom: "20px",
    right: "20px",
    background: "rgba(24, 24, 32, 0.85)",
    backdropFilter: "blur(10px)",
    WebkitBackdropFilter: "blur(10px)",
    border: "1px solid rgba(165, 227, 255, 0.4)",
    borderRadius: "9999px",
    color: "#a5e3ff",
    padding: "10px 18px",
    fontSize: "13px",
    fontWeight: "600",
    cursor: "pointer",
    zIndex: "9000",
    boxShadow: "0 6px 20px rgba(0,0,0,0.5)",
    display: "inline-flex",
    alignItems: "center",
    gap: "8px",
    transition: "all 0.2s ease",
    animation: "fadeIn 0.5s ease",
  });

  btn.addEventListener("pointerdown", (e) => e.stopPropagation());
  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    showObservationForm();
  });

  document.body.appendChild(btn);
  promptBtnEl = btn;
}

export function showObservationForm(): void {
  if (formContainerEl) {
    formContainerEl.style.display = "flex";
    return;
  }

  const session = getCurrentSession();
  const totalSec = Math.round((performance.now() - sessionStartPerf) / 1000);
  const nextTesterNum = testHistory.length + 1;

  // Determine if played past 2 minutes
  if (pastTwoMinutesReached && tapsAfterTwoMinutes > 0) {
    playedPastTwoMinutes = true;
  }

  const container = document.createElement("div");
  container.id = "feeltest-modal";
  Object.assign(container.style, {
    position: "fixed",
    top: "0",
    left: "0",
    width: "100%",
    height: "100%",
    background: "rgba(0, 0, 0, 0.75)",
    backdropFilter: "blur(8px)",
    WebkitBackdropFilter: "blur(8px)",
    display: "flex",
    justifyContent: "center",
    alignItems: "center",
    zIndex: "99999",
    padding: "16px",
    boxSizing: "border-box",
  });

  // Stop events from reaching canvas
  container.addEventListener("pointerdown", (e) => e.stopPropagation());
  container.addEventListener("click", (e) => e.stopPropagation());

  container.innerHTML = `
    <div style="
      background: #111116;
      border: 1px solid rgba(255, 255, 255, 0.15);
      border-radius: 16px;
      padding: 24px;
      width: 100%;
      max-width: 440px;
      color: #f1f5f9;
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      box-shadow: 0 20px 40px rgba(0,0,0,0.8);
    ">
      <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 16px;">
        <h2 style="margin: 0; font-size: 18px; font-weight: 600; color: #a5e3ff;">📋 Feel Test Observation</h2>
        <button id="ft-close-btn" style="background: none; border: none; color: #94a3b8; font-size: 18px; cursor: pointer;">✕</button>
      </div>

      <!-- Live metrics summary -->
      <div style="background: rgba(255,255,255,0.04); border-radius: 8px; padding: 12px; margin-bottom: 16px; font-size: 12px; line-height: 1.6;">
        <div style="display: flex; justify-content: space-between;">
          <span style="color: #94a3b8;">Session duration:</span>
          <span style="font-weight: 600;">${Math.floor(totalSec / 60)}m ${totalSec % 60}s</span>
        </div>
        <div style="display: flex; justify-content: space-between;">
          <span style="color: #94a3b8;">Total taps:</span>
          <span>${tapTimestamps.length}</span>
        </div>
        <div style="display: flex; justify-content: space-between;">
          <span style="color: #94a3b8;">Kept playing past 2 min without prompt:</span>
          <span style="font-weight: 600; color: ${playedPastTwoMinutes ? '#4ade80' : '#f87171'};">
            ${playedPastTwoMinutes ? 'YES (' + tapsAfterTwoMinutes + ' taps past 2m)' : 'NO'}
          </span>
        </div>
      </div>

      <form id="ft-form" style="display: flex; flex-direction: column; gap: 14px;">
        <div>
          <label style="display: block; font-size: 12px; font-weight: 500; color: #cbd5e1; margin-bottom: 6px;">Tester Identifier:</label>
          <input type="text" id="ft-tester-id" value="Tester #${nextTesterNum}" style="
            width: 100%;
            background: rgba(255,255,255,0.06);
            border: 1px solid rgba(255,255,255,0.18);
            border-radius: 8px;
            padding: 8px 12px;
            color: #fff;
            font-size: 13px;
            box-sizing: border-box;
            outline: none;
          "/>
        </div>

        <div>
          <label style="display: block; font-size: 12px; font-weight: 500; color: #cbd5e1; margin-bottom: 6px;">
            Tester Reaction:
          </label>
          <div style="display: flex; gap: 8px;">
            <label style="flex: 1; display: flex; align-items: center; justify-content: center; gap: 6px; background: rgba(255,255,255,0.06); border: 1px solid rgba(255,255,255,0.15); border-radius: 8px; padding: 10px 4px; font-size: 12px; cursor: pointer;">
              <input type="radio" name="ft-reaction" value="smiled" checked style="accent-color: #38bdf8;"/>
              smiled
            </label>
            <label style="flex: 1; display: flex; align-items: center; justify-content: center; gap: 6px; background: rgba(255,255,255,0.06); border: 1px solid rgba(255,255,255,0.15); border-radius: 8px; padding: 10px 4px; font-size: 12px; cursor: pointer;">
              <input type="radio" name="ft-reaction" value="said one more" style="accent-color: #38bdf8;"/>
              said one more
            </label>
            <label style="flex: 1; display: flex; align-items: center; justify-content: center; gap: 6px; background: rgba(255,255,255,0.06); border: 1px solid rgba(255,255,255,0.15); border-radius: 8px; padding: 10px 4px; font-size: 12px; cursor: pointer;">
              <input type="radio" name="ft-reaction" value="neither" style="accent-color: #38bdf8;"/>
              neither
            </label>
          </div>
        </div>

        <div>
          <label style="display: block; font-size: 12px; font-weight: 500; color: #cbd5e1; margin-bottom: 6px;">
            Optional Qualitative Notes:
          </label>
          <textarea id="ft-notes" rows="3" placeholder="Quotes, physical demeanor, volume changes, comments on harmony..." style="
            width: 100%;
            background: rgba(255,255,255,0.06);
            border: 1px solid rgba(255,255,255,0.18);
            border-radius: 8px;
            padding: 8px 12px;
            color: #fff;
            font-size: 12px;
            font-family: inherit;
            box-sizing: border-box;
            outline: none;
            resize: vertical;
          "></textarea>
        </div>

        <div style="display: flex; gap: 10px; margin-top: 6px;">
          <button type="submit" style="
            flex: 1;
            background: #0284c7;
            color: #fff;
            border: none;
            border-radius: 8px;
            padding: 10px;
            font-size: 13px;
            font-weight: 600;
            cursor: pointer;
            transition: background 0.15s;
          ">💾 Save Record</button>

          <button type="button" id="ft-csv-btn" style="
            background: rgba(255,255,255,0.08);
            color: #e2e8f0;
            border: 1px solid rgba(255,255,255,0.18);
            border-radius: 8px;
            padding: 10px 14px;
            font-size: 13px;
            font-weight: 500;
            cursor: pointer;
          ">📊 CSV Export</button>
        </div>

        <div id="ft-save-msg" style="display: none; font-size: 12px; color: #4ade80; text-align: center; margin-top: 4px;">
          ✓ Observation saved locally!
        </div>
      </form>
    </div>
  `;

  document.body.appendChild(container);
  formContainerEl = container;

  // Form close
  document.getElementById("ft-close-btn")?.addEventListener("click", () => {
    container.style.display = "none";
  });

  // CSV button
  document.getElementById("ft-csv-btn")?.addEventListener("click", () => {
    downloadFeelTestCSV();
  });

  // Form submit
  document.getElementById("ft-form")?.addEventListener("submit", (e) => {
    e.preventDefault();
    const testerId = (document.getElementById("ft-tester-id") as HTMLInputElement)?.value || `Tester #${nextTesterNum}`;
    const reactionRadio = document.querySelector('input[name="ft-reaction"]:checked') as HTMLInputElement;
    const reaction = (reactionRadio?.value || "neither") as FeelTestObservation["reaction"];
    const notes = (document.getElementById("ft-notes") as HTMLTextAreaElement)?.value || "";

    const record: FeelTestObservation = {
      id: `feeltest_${Date.now()}`,
      testerId,
      timestampIso: new Date().toISOString(),
      sessionDurationSec: totalSec,
      firstTapMs: session.first_tap_ms,
      tapsInFirst30s: session.taps_in_first_30s,
      totalTaps: tapTimestamps.length,
      playedPast2Min: playedPastTwoMinutes,
      tapsPast2Min: tapsAfterTwoMinutes,
      reaction,
      notes,
    };

    testHistory.push(record);
    saveHistory();

    const saveMsg = document.getElementById("ft-save-msg");
    if (saveMsg) saveMsg.style.display = "block";

    setTimeout(() => {
      container.style.display = "none";
      if (promptBtnEl) promptBtnEl.style.display = "none";
    }, 1200);
  });
}

// ─── Storage Helpers ──────────────────────────────────────────────────────────

function loadHistory(): void {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) testHistory = parsed;
    }
  } catch {
    testHistory = [];
  }
}

function saveHistory(): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(testHistory));
  } catch {}
}

function escapeCsv(value: string): string {
  if (value.includes(",") || value.includes('"') || value.includes("\n")) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}
