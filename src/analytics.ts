/**
 * analytics.ts — Privacy-first, local-only analytics.
 *
 * Requirements:
 * • No cookies, no third-party scripts, no personal data, no network calls.
 * • Tracks:
 *   - first_tap_ms: time from page load to first tap
 *   - taps_in_first_30s: total taps within the first 30 seconds of session
 *   - session_length: duration of session in seconds
 *   - reached_2_minutes: whether the session reached 120 seconds
 * • Stores in memory and localStorage (safely wrapped in try/catch).
 * • Provides downloadAnalyticsCSV() for client-side export.
 */

export interface SessionRecord {
  id: string;
  startTimeIso: string;
  first_tap_ms: number | null;
  taps_in_first_30s: number;
  session_length_s: number;
  reached_2_minutes: boolean;
}

const STORAGE_KEY = "ripple_local_analytics_v1";

// Session start references
const sessionStartPerf = performance.now();
const sessionStartDate = new Date();

// Current in-memory session record
const currentSession: SessionRecord = {
  id: `session_${sessionStartDate.getTime()}`,
  startTimeIso: sessionStartDate.toISOString(),
  first_tap_ms: null,
  taps_in_first_30s: 0,
  session_length_s: 0,
  reached_2_minutes: false,
};

// Historical session records
let allSessions: SessionRecord[] = [];

// Initialise storage and listeners
initStorage();
startPeriodicSync();

// ─── Public API ───────────────────────────────────────────────────────────────

/**
 * Record a user tap for analytics.
 */
export function recordTap(): void {
  const elapsedMs = performance.now() - sessionStartPerf;

  if (currentSession.first_tap_ms === null) {
    currentSession.first_tap_ms = Math.round(elapsedMs);
  }

  if (elapsedMs <= 30_000) {
    currentSession.taps_in_first_30s++;
  }

  updateSessionLength();
  saveSessions();
}

/**
 * Returns a copy of the current live session metrics.
 */
export function getCurrentSession(): Readonly<SessionRecord> {
  updateSessionLength();
  return { ...currentSession };
}

/**
 * Generates and downloads the analytics history as a CSV file.
 */
export function downloadAnalyticsCSV(): void {
  updateSessionLength();
  saveSessions();

  const headers = [
    "session_id",
    "start_time_iso",
    "first_tap_ms",
    "taps_in_first_30s",
    "session_length_seconds",
    "reached_2_minutes",
  ];

  const rows = allSessions.map((s) => [
    s.id,
    s.startTimeIso,
    s.first_tap_ms !== null ? s.first_tap_ms : "",
    s.taps_in_first_30s,
    s.session_length_s,
    s.reached_2_minutes ? "true" : "false",
  ]);

  const csvLines = [headers.join(","), ...rows.map((r) => r.join(","))];
  const csvContent = csvLines.join("\r\n");

  const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `ripple_analytics_${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

// ─── Storage & Lifecycle ──────────────────────────────────────────────────────

function initStorage(): void {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as SessionRecord[];
      if (Array.isArray(parsed)) {
        allSessions = parsed;
      }
    }
  } catch {
    // localStorage may be blocked or restricted; fallback gracefully to memory-only
    allSessions = [];
  }

  // Ensure current session is present in list
  const existingIndex = allSessions.findIndex((s) => s.id === currentSession.id);
  if (existingIndex >= 0) {
    allSessions[existingIndex] = currentSession;
  } else {
    allSessions.push(currentSession);
  }

  saveSessions();
}

function updateSessionLength(): void {
  const elapsedSec = Math.round((performance.now() - sessionStartPerf) / 1000);
  currentSession.session_length_s = elapsedSec;
  if (elapsedSec >= 120) {
    currentSession.reached_2_minutes = true;
  }
}

function saveSessions(): void {
  try {
    const idx = allSessions.findIndex((s) => s.id === currentSession.id);
    if (idx >= 0) {
      allSessions[idx] = currentSession;
    }
    localStorage.setItem(STORAGE_KEY, JSON.stringify(allSessions));
  } catch {
    // Storage quota exceeded or blocked; silent catch preserves in-memory operation
  }
}

function startPeriodicSync(): void {
  // Update length every 2 seconds
  window.setInterval(() => {
    updateSessionLength();
    saveSessions();
  }, 2000);

  // Sync on page unload / hide
  window.addEventListener("visibilitychange", () => {
    updateSessionLength();
    saveSessions();
  });

  window.addEventListener("beforeunload", () => {
    updateSessionLength();
    saveSessions();
  });
}
