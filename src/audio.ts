/**
 * audio.ts — Web Audio API synthesis engine for Ripple.
 *
 * Features:
 * • User-gesture unlocked AudioContext (iOS Safari compliant).
 * • Soft synth voice (sine + detuned quiet triangle, soft envelope, low-pass filter).
 * • Voice pool of up to 24 simultaneous voices with graceful 50ms crossfade eviction.
 * • Synthesised convolution reverb impulse response (no external audio files).
 * • Master limiter (DynamicsCompressor) and gentle low-pass filter.
 * • Magnetic timing: eighth-note grid at 70 BPM with light swing and lookahead scheduler.
 * • Interference reward: plays a soft harmonic fifth above the lower note (max 4/sec).
 * • Centralised tunable constants in config.ts.
 */

import { CONFIG } from "./config.js";
import { SCALES, DEFAULT_SCALE_ID } from "./scales.js";
import type { ScalePreset } from "./scales.js";

// ─── Types ────────────────────────────────────────────────────────────────────

interface VoiceNodes {
  osc1: OscillatorNode;
  osc2: OscillatorNode;
  osc2Atten: GainNode;
  mixGain: GainNode;
  envGain: GainNode;
  voiceLP: BiquadFilterNode;
  dryGain: GainNode;
  sendGain: GainNode;
}

interface Voice {
  alive: boolean;
  bornAt: number;
  nodes: VoiceNodes | null;
}

interface QueuedNote {
  freq: number;
  cutoff: number;
  reverbWet: number;
  volume: number;
  time: number;
  attackS: number;
  releaseS: number;
  isSoftSineOnly?: boolean;
}

// ─── Module State ─────────────────────────────────────────────────────────────

let ctx: AudioContext | null = null;

let masterBus: GainNode | null = null;
let masterLP: BiquadFilterNode | null = null;
let limiter: DynamicsCompressorNode | null = null;
let reverb: ConvolverNode | null = null;
let reverbReturn: GainNode | null = null;

const pool: Voice[] = [];
const noteQueue: QueuedNote[] = [];
let schedulerTimer: number | null = null;

let activeScale: ScalePreset =
  SCALES.find((s) => s.id === DEFAULT_SCALE_ID) ?? SCALES[0]!;

let magneticTimingEnabled: boolean = CONFIG.timing.magneticEnabledDefault;

// Rate-limiting timestamps for interference reward
const interferenceTimestamps: number[] = [];

export interface PingResult {
  freq: number;
  scheduledTime: number;
  schedulingDelayMs: number;
  baseLatencyMs: number;
  outputLatencyMs: number;
}

// ─── Public API ───────────────────────────────────────────────────────────────

/**
 * Returns the number of currently active synthesizer voices.
 */
export function getLiveVoiceCount(): number {
  let count = 0;
  for (let i = 0; i < pool.length; i++) {
    if (pool[i]!.alive) count++;
  }
  return count;
}

/**
 * Returns current Web Audio hardware & output latency estimates in ms.
 */
export function getAudioLatencies(): { baseLatencyMs: number; outputLatencyMs: number } {
  if (!ctx) return { baseLatencyMs: 0, outputLatencyMs: 0 };
  const base = (ctx.baseLatency || 0) * 1000;
  const output = ((ctx as unknown as { outputLatency?: number }).outputLatency || 0) * 1000;
  return {
    baseLatencyMs: Math.round(base * 10) / 10,
    outputLatencyMs: Math.round(output * 10) / 10,
  };
}

/**
 * Initializes the audio subsystem if needed (or warms up on user interaction).
 */
export function initAudio(): void {
  ensureCtx();
}

/**
 * Toggle or query magnetic timing.
 */
export function setMagneticTiming(enabled: boolean): void {
  magneticTimingEnabled = enabled;
}

export function isMagneticTimingEnabled(): boolean {
  return magneticTimingEnabled;
}

export function toggleMagneticTiming(): boolean {
  magneticTimingEnabled = !magneticTimingEnabled;
  return magneticTimingEnabled;
}

/**
 * Set the musical scale preset.
 */
export function setScale(id: string): void {
  const found = SCALES.find((s) => s.id === id);
  if (found) activeScale = found;
}

export function getActiveScaleId(): string {
  return activeScale.id;
}

/**
 * Calculates musical note frequency for a given normalized horizontal coordinate (0..1).
 */
export function getFrequencyForX(xNorm: number): number {
  return xToFreq(clamp01(xNorm), activeScale);
}

/**
 * Synthesises and plays a note for a ring spawn.
 *
 * @param x       Canvas X coordinate in device pixels.
 * @param y       Canvas Y coordinate in device pixels.
 * @param width   Canvas width in device pixels.
 * @param height  Canvas height in device pixels.
 * @param speed   Pointer speed in px/ms.
 * @param volumeMultiplier Optional volume scaling (e.g. For quiet idle ripples).
 * @returns Frequency of the note and scheduled playback time in audio seconds.
 */
export function playPing(
  x: number,
  y: number,
  width: number,
  height: number,
  speed: number,
  volumeMultiplier = 1.0,
): PingResult | null {
  const audioCtx = ensureCtx();
  if (!audioCtx) return null;

  const now = audioCtx.currentTime;
  const xN = clamp01(x / width);
  const yN = clamp01(y / height);

  const freq = xToFreq(xN, activeScale);
  const cutoff = lerp(CONFIG.audio.cutoffTopHz, CONFIG.audio.cutoffBottomHz, yN);
  const reverbWet = lerp(CONFIG.audio.reverbWetTop, CONFIG.audio.reverbWetBottom, yN);

  const rawVol = clamp(
    CONFIG.audio.volumeMin + speed * CONFIG.audio.speedScale,
    CONFIG.audio.volumeMin,
    CONFIG.audio.volumeMax,
  );
  const volume = rawVol * volumeMultiplier;

  // Magnetic grid snapping
  const targetTime = findMagneticGridTime(now) ?? now;

  enqueueNote({
    freq,
    cutoff,
    reverbWet,
    volume,
    time: targetTime,
    attackS: CONFIG.audio.attackS,
    releaseS: CONFIG.audio.releaseS,
  });

  const baseLatencyMs = (audioCtx.baseLatency || 0) * 1000;
  const outputLatencyMs =
    ((audioCtx as unknown as { outputLatency?: number }).outputLatency || 0) * 1000;
  const schedulingDelayMs = Math.max(0, targetTime - now) * 1000;

  return {
    freq,
    scheduledTime: targetTime,
    schedulingDelayMs: Math.round(schedulingDelayMs * 10) / 10,
    baseLatencyMs: Math.round(baseLatencyMs * 10) / 10,
    outputLatencyMs: Math.round(outputLatencyMs * 10) / 10,
  };
}

/**
 * Plays an interference reward (soft fifth above the lower note) if within the
 * rate limit of at most 4 per second.
 *
 * @param lowerFreq Frequency of the lower of the two intersecting rings.
 * @param yNorm     Normalized Y coordinate (0..1) of intersection point.
 * @returns true if the reward was played; false if rate-limited.
 */
export function playInterferenceReward(lowerFreq: number, yNorm = 0.5): boolean {
  const nowMs = performance.now();

  // Prune interference history older than 1 second
  while (
    interferenceTimestamps.length > 0 &&
    nowMs - interferenceTimestamps[0]! > 1000
  ) {
    interferenceTimestamps.shift();
  }

  // Rate limit: at most 4 per second
  if (interferenceTimestamps.length >= CONFIG.interference.maxTriggersPerSecond) {
    return false;
  }

  interferenceTimestamps.push(nowMs);

  const audioCtx = ensureCtx();
  if (!audioCtx) return false;

  const fifthFreq = lowerFreq * CONFIG.interference.intervalRatio;
  const cutoff = lerp(
    CONFIG.audio.cutoffTopHz * 1.1,
    CONFIG.audio.cutoffBottomHz * 1.5,
    clamp01(yNorm),
  );
  const reverbWet = Math.min(
    0.95,
    lerp(CONFIG.audio.reverbWetTop + 0.2, CONFIG.audio.reverbWetBottom + 0.15, clamp01(yNorm)),
  );

  enqueueNote({
    freq: fifthFreq,
    cutoff,
    reverbWet,
    volume: CONFIG.interference.noteVolume,
    time: audioCtx.currentTime,
    attackS: 0.015,
    releaseS: CONFIG.interference.noteReleaseS,
    isSoftSineOnly: true,
  });

  return true;
}

// ─── Magnetic Grid & Lookahead Scheduler ──────────────────────────────────────

/**
 * Computes magnetic grid snapped time if current time is within magneticWindowS of an
 * eighth-note grid step at the configured BPM with light swing.
 */
function findMagneticGridTime(nowAudioTime: number): number | null {
  if (!magneticTimingEnabled) return null;

  const step = CONFIG.timing.stepDurationS;
  const swing = CONFIG.timing.swingRatio;
  const windowS = CONFIG.timing.magneticWindowS;

  const approxK = Math.floor(nowAudioTime / step);
  let bestStepTime: number | null = null;
  let minDiff = Infinity;

  // Check nearby eighth note steps
  for (let k = approxK - 1; k <= approxK + 2; k++) {
    if (k < 0) continue;
    // Even step = on-beat; odd step = swung upbeat
    const isOdd = k % 2 !== 0;
    const stepTime = isOdd ? (k + swing) * step : k * step;
    const diff = Math.abs(stepTime - nowAudioTime);

    if (diff <= windowS && diff < minDiff) {
      minDiff = diff;
      bestStepTime = stepTime;
    }
  }

  if (bestStepTime !== null) {
    // If the step was slightly in the past (e.g. 20ms ago), clamp to current audio time
    return Math.max(nowAudioTime, bestStepTime);
  }
  return null;
}

function enqueueNote(note: QueuedNote): void {
  noteQueue.push(note);
  processLookaheadQueue();
}

function startScheduler(): void {
  if (schedulerTimer !== null) return;
  schedulerTimer = window.setInterval(() => {
    processLookaheadQueue();
  }, CONFIG.timing.schedulerIntervalS * 1000);
}

function processLookaheadQueue(): void {
  if (!ctx) return;
  const horizon = ctx.currentTime + CONFIG.timing.lookaheadS;

  while (noteQueue.length > 0) {
    // Look at first note
    if (noteQueue[0]!.time <= horizon) {
      const note = noteQueue.shift()!;
      const voice = acquireVoice();
      buildAndPlayVoice(ctx, voice, note);
    } else {
      break;
    }
  }
}

// ─── Graph Construction & Voice Lifecycle ─────────────────────────────────────

function ensureCtx(): AudioContext | null {
  if (!ctx) {
    try {
      ctx = new AudioContext();
    } catch {
      return null;
    }
    buildMasterGraph(ctx);
    startScheduler();
  }

  if (ctx.state === "suspended") {
    ctx.resume().catch(() => {});
  }
  return ctx;
}

function buildMasterGraph(audioCtx: AudioContext): void {
  // Synthesised impulse response reverb (no sample files)
  reverb = audioCtx.createConvolver();
  reverb.buffer = generateIR(
    audioCtx,
    CONFIG.audio.irDurationS,
    CONFIG.audio.irDecay,
  );

  reverbReturn = audioCtx.createGain();
  reverbReturn.gain.value = 1.0;

  masterBus = audioCtx.createGain();
  masterBus.gain.value = 1.0;

  // Gentle high-frequency roll-off
  masterLP = audioCtx.createBiquadFilter();
  masterLP.type = "lowpass";
  masterLP.frequency.value = CONFIG.audio.masterLpFreq;
  masterLP.Q.value = 0.5;

  // Near-brick-wall limiter to protect ears during dense overlapping play
  limiter = audioCtx.createDynamicsCompressor();
  limiter.threshold.value = CONFIG.audio.limiterThresholdDb;
  limiter.knee.value = 3;
  limiter.ratio.value = CONFIG.audio.limiterRatio;
  limiter.attack.value = 0.001;
  limiter.release.value = 0.08;

  reverb.connect(reverbReturn);
  reverbReturn.connect(masterBus);
  masterBus.connect(masterLP);
  masterLP.connect(limiter);
  limiter.connect(audioCtx.destination);
}

function buildAndPlayVoice(
  audioCtx: AudioContext,
  voice: Voice,
  note: QueuedNote,
): void {
  const { freq, cutoff, reverbWet, volume, time, attackS, releaseS, isSoftSineOnly } =
    note;

  const osc1 = audioCtx.createOscillator();
  osc1.type = "sine";
  osc1.frequency.value = freq;

  const osc2 = audioCtx.createOscillator();
  osc2.type = "triangle";
  osc2.frequency.value = freq;
  osc2.detune.value = (Math.random() - 0.5) * 6; // ±3 cents warmth

  const osc2Atten = audioCtx.createGain();
  osc2Atten.gain.value = isSoftSineOnly ? 0.0 : CONFIG.audio.osc2TriangleAtten;

  const mixGain = audioCtx.createGain();
  mixGain.gain.value = 1.0;

  const envGain = audioCtx.createGain();
  const startTime = Math.max(audioCtx.currentTime, time);

  // Set gain curve
  envGain.gain.setValueAtTime(0.0001, startTime);
  envGain.gain.linearRampToValueAtTime(
    CONFIG.audio.peakGain * volume,
    startTime + attackS,
  );
  envGain.gain.exponentialRampToValueAtTime(0.0001, startTime + attackS + releaseS);

  const voiceLP = audioCtx.createBiquadFilter();
  voiceLP.type = "lowpass";
  voiceLP.frequency.value = cutoff;
  voiceLP.Q.value = 0.8;

  const dryGain = audioCtx.createGain();
  dryGain.gain.value = Math.max(0.05, 1.0 - reverbWet * 0.65);

  const sendGain = audioCtx.createGain();
  sendGain.gain.value = reverbWet;

  // Signal graph
  osc1.connect(mixGain);
  if (!isSoftSineOnly) {
    osc2.connect(osc2Atten);
    osc2Atten.connect(mixGain);
  }
  mixGain.connect(envGain);
  envGain.connect(voiceLP);
  voiceLP.connect(dryGain);
  voiceLP.connect(sendGain);

  dryGain.connect(masterBus!);
  sendGain.connect(reverb!);

  const totalDuration = attackS + releaseS + 0.1;
  osc1.start(startTime);
  if (!isSoftSineOnly) osc2.start(startTime);
  osc1.stop(startTime + totalDuration);
  if (!isSoftSineOnly) osc2.stop(startTime + totalDuration);

  const nodes: VoiceNodes = {
    osc1,
    osc2,
    osc2Atten,
    mixGain,
    envGain,
    voiceLP,
    dryGain,
    sendGain,
  };

  voice.nodes = nodes;
  voice.alive = true;
  voice.bornAt = performance.now();

  osc1.onended = () => {
    disconnectVoiceNodes(nodes);
    voice.alive = false;
    voice.nodes = null;
  };
}

function disconnectVoiceNodes(n: VoiceNodes): void {
  try { n.osc1.disconnect(); } catch {}
  try { n.osc2.disconnect(); } catch {}
  try { n.osc2Atten.disconnect(); } catch {}
  try { n.mixGain.disconnect(); } catch {}
  try { n.envGain.disconnect(); } catch {}
  try { n.voiceLP.disconnect(); } catch {}
  try { n.dryGain.disconnect(); } catch {}
  try { n.sendGain.disconnect(); } catch {}
}

function acquireVoice(): Voice {
  for (const v of pool) {
    if (!v.alive) return v;
  }

  if (pool.length < CONFIG.audio.maxVoices) {
    const v: Voice = { alive: false, bornAt: 0, nodes: null };
    pool.push(v);
    return v;
  }

  // Evict oldest voice with smooth 50ms fade
  let oldest = pool[0]!;
  for (const v of pool) {
    if (v.bornAt < oldest.bornAt) oldest = v;
  }

  if (oldest.nodes && ctx) {
    const t = ctx.currentTime;
    const env = oldest.nodes.envGain;
    env.gain.cancelScheduledValues(t);
    env.gain.setValueAtTime(env.gain.value, t);
    env.gain.linearRampToValueAtTime(0.0001, t + CONFIG.audio.evictFadeS);
    const stopAt = t + CONFIG.audio.evictFadeS + 0.01;
    try { oldest.nodes.osc1.stop(stopAt); } catch {}
    try { oldest.nodes.osc2.stop(stopAt); } catch {}
  }

  oldest.alive = false;
  return oldest;
}

// ─── Impulse Response Generation ─────────────────────────────────────────────

function generateIR(
  audioCtx: AudioContext,
  durationS: number,
  decay: number,
): AudioBuffer {
  const sr = audioCtx.sampleRate;
  const len = Math.floor(sr * durationS);
  const buf = audioCtx.createBuffer(2, len, sr);

  for (let ch = 0; ch < 2; ch++) {
    const data = buf.getChannelData(ch);
    for (let i = 0; i < len; i++) {
      const env = Math.pow(1 - i / len, decay);
      data[i] = (Math.random() * 2 - 1) * env;
    }
    // Pre-delay smoothing
    for (let i = 1; i < 64 && i < len; i++) {
      data[i] = data[i]! * 0.1 + (data[i - 1] ?? 0) * 0.9;
    }
  }
  return buf;
}

// ─── Scale & Math Helpers ────────────────────────────────────────────────────

function xToFreq(xNorm: number, scale: ScalePreset): number {
  const notes: number[] = [];
  for (let oct = 0; oct < scale.octaves; oct++) {
    for (const semi of scale.semitones) {
      notes.push(scale.rootMidi + oct * 12 + semi);
    }
  }
  const idx = Math.round(xNorm * (notes.length - 1));
  const midi = notes[clampInt(idx, 0, notes.length - 1)]!;
  return 440 * Math.pow(2, (midi - 69) / 12);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function clampInt(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}
