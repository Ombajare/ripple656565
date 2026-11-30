/**
 * config.ts — Central configuration for Ripple.
 *
 * All tunable parameters are grouped here so you can easily customize
 * timing, synthesis, visual feel, idle behaviour, and accessibility.
 */

export const CONFIG = {
  // ─── Timing & Magnetic Grid ───────────────────────────────────────────────
  timing: {
    /** Beats per minute. */
    bpm: 70,
    /**
     * Eighth-note grid step duration in seconds: 60 / (bpm * 2).
     * At 70 BPM: ~0.42857 s (~428.6 ms per eighth-note step).
     */
    get stepDurationS(): number {
      return 60 / (this.bpm * 2);
    },
    /**
     * Light swing ratio (0 = straight grid, 0.08 = ~54/46 light swing).
     * Off-beats (odd eighth notes) are delayed by swingRatio * stepDurationS.
     */
    swingRatio: 0.08,
    /**
     * Magnetic snapping window in seconds (120 ms).
     * If a tap occurs within this window of a grid step, it snaps to it.
     */
    magneticWindowS: 0.12,
    /** Lookahead scheduler interval in seconds (25 ms). */
    schedulerIntervalS: 0.025,
    /** Lookahead scheduling horizon in seconds (100 ms). */
    lookaheadS: 0.1,
    /** Default state for magnetic timing snapping. */
    magneticEnabledDefault: true,
  },

  // ─── Interference Reward ──────────────────────────────────────────────────
  interference: {
    /** Maximum number of interference sound & shimmer triggers per second. */
    maxTriggersPerSecond: 4,
    /** Frequency ratio for the harmony above the lower note (3:2 = perfect fifth). */
    intervalRatio: 1.5,
    /** Synth volume for the interference harmony note (relative to normal ping). */
    noteVolume: 0.22,
    /** Synth release time in seconds for the soft fifth note. */
    noteReleaseS: 1.2,
    /** Number of shimmer spark particles generated per ring intersection. */
    shimmerParticleCount: 10,
    /** Lifetime of shimmer particles in milliseconds. */
    shimmerLifetimeMs: 800,
    /** Shimmer particle size in CSS pixels. */
    shimmerSizePx: 2.0,
  },

  // ─── Idle Behaviour ───────────────────────────────────────────────────────
  idle: {
    /** Milliseconds of inactivity before idle mode activates (20 seconds). */
    timeoutMs: 20_000,
    /** Minimum interval between automatic idle ripples in milliseconds. */
    autoRippleMinIntervalMs: 4_000,
    /** Maximum interval between automatic idle ripples in milliseconds. */
    autoRippleMaxIntervalMs: 8_000,
    /** Volume scaling factor for automatic idle ripples (very quiet). */
    autoRippleVolumeFactor: 0.18,
    /** Number of drifting fireflies in standard performance mode. */
    fireflyCount: 22,
    /** Drifting speed range in pixels per second. */
    fireflyMinSpeedPx: 10,
    fireflyMaxSpeedPx: 30,
    /** Firefly visual radius in pixels. */
    fireflyRadiusPx: 2.2,
    /** Glow aura radius in pixels. */
    fireflyGlowRadiusPx: 9,
    /** Pulse rate in radians per second. */
    fireflyPulseRate: 1.8,
  },

  // ─── Safety & Accessibility ───────────────────────────────────────────────
  safety: {
    /** Maximum allowed screen flashes per second (WCAG limit: 3/sec). */
    maxFlashesPerSecond: 3,
    /** Evaluation window for flash rate limiting in milliseconds. */
    flashWindowMs: 1_000,
    /**
     * In Reduced Motion mode:
     * - Rings expand slower by this factor (longer lifetime).
     */
    reducedMotionExpansionSlowdown: 1.5,
    /** Max radius scale factor in Reduced Motion mode (smaller rings). */
    reducedMotionRadiusFactor: 0.24,
    /** Soft initial alpha ramp to eliminate sudden visual flash on spawn. */
    reducedMotionSoftAttackMs: 200,
  },

  // ─── Performance Monitoring ───────────────────────────────────────────────
  performance: {
    /** Target frame time threshold in milliseconds (20 ms = 50 FPS). */
    frameTimeThresholdMs: 20,
    /** Continuous duration in milliseconds above threshold to trigger low detail (2 s). */
    slowDurationThresholdMs: 2_000,
    /** Reduced glow passes per ring in low detail mode (1 instead of 3). */
    lowDetailGlowLayers: 1,
    /** Reduced fireflies count in low detail mode. */
    lowDetailFireflyCount: 6,
  },

  // ─── Audio Synthesis Engine ───────────────────────────────────────────────
  audio: {
    maxVoices: 24,
    attackS: 0.006,
    releaseS: 1.9,
    peakGain: 0.32,
    osc2TriangleAtten: 0.12,
    evictFadeS: 0.05,
    masterLpFreq: 15_000,
    limiterThresholdDb: -6,
    limiterRatio: 20,
    cutoffTopHz: 7_000,
    cutoffBottomHz: 350,
    reverbWetTop: 0.06,
    reverbWetBottom: 0.8,
    speedScale: 0.004,
    volumeMin: 0.3,
    volumeMax: 1.0,
    irDurationS: 2.8,
    irDecay: 2.3,
  },

  // ─── Visual Renderer ──────────────────────────────────────────────────────
  renderer: {
    maxRings: 150,
    lifetimeMinMs: 4_000,
    lifetimeMaxMs: 6_000,
    maxRadiusFactor: 0.42,
    lineWidthPx: 1.5,
    fadeAlpha: 0.04,
    standardGlowLayers: 3,
  },
} as const;

export type RippleConfig = typeof CONFIG;
