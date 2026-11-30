/**
 * scales.ts — Immutable scale/preset data.
 *
 * Add more scales here; audio.ts reads them without code changes.
 * `semitones` lists intervals within one octave (root = 0).
 * `rootMidi`  is the MIDI note number of the root (60 = C4, 69 = A4 …).
 * `octaves`   controls how many octaves the horizontal axis spans.
 */

export interface ScalePreset {
  id: string;
  name: string;
  /** Interval semitones within one octave, ascending. Root = 0. */
  semitones: number[];
  /** MIDI note of the lowest root note. */
  rootMidi: number;
  /** Number of octaves to lay across the X axis. */
  octaves: number;
}

export const SCALES: readonly ScalePreset[] = [
  {
    id: "major_pentatonic",
    name: "Major Pentatonic",
    semitones: [0, 2, 4, 7, 9],
    rootMidi: 60, // C4
    octaves: 2,
  },
  {
    id: "raga_bhoopali",
    name: "Rāga Bhūpālī",
    // Bhupali = major pentatonic but rooted on G (classical treatment: Sa Re Ga Pa Dha)
    semitones: [0, 2, 4, 7, 9],
    rootMidi: 55, // G3 — lower, warmer register
    octaves: 2,
  },
  {
    id: "hirajoshi",
    name: "Hirajoshi",
    // Japanese koto scale: Sa, Re, koMi, Pa, koNi
    semitones: [0, 2, 3, 7, 8],
    rootMidi: 60, // C4
    octaves: 2,
  },
  {
    id: "blues",
    name: "Blues",
    semitones: [0, 3, 5, 6, 7, 10],
    rootMidi: 57, // A3
    octaves: 2,
  },
] as const;

export const DEFAULT_SCALE_ID = "major_pentatonic";
