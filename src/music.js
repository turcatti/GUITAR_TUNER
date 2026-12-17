// Note math: names, MIDI numbers, frequencies and cents.
// MIDI: C4 = 60, A4 = 69.

export const NOTE_NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];

const LETTER_PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

export const A4_DEFAULT = 440;
export const A4_MIN = 415;
export const A4_MAX = 466;

/** Parse "A♯3", "E♭2", "F#1", "Bb0" → MIDI number. Returns null if invalid. */
export function parseNote(text) {
  const m = /^([A-Ga-g])(♯|#|♭|b)?(-?\d+)$/.exec(String(text).trim());
  if (!m) return null;
  let pc = LETTER_PC[m[1].toUpperCase()];
  if (m[2] === '♯' || m[2] === '#') pc += 1;
  else if (m[2] === '♭' || m[2] === 'b') pc -= 1;
  return (Number(m[3]) + 1) * 12 + pc;
}

/** MIDI → { name: "A♯", octave: 3, full: "A♯3" } (sharps). */
export function midiToName(midi) {
  const pc = ((midi % 12) + 12) % 12;
  const octave = Math.floor(midi / 12) - 1;
  const name = NOTE_NAMES[pc];
  return { name, octave, full: name + octave };
}

/** Split a stored note string into its letter part and octave: "E♭2" → { name: "E♭", octave: 2 }. */
export function splitNote(text) {
  const m = /^(.*?)(-?\d+)$/.exec(String(text).trim());
  return m ? { name: m[1], octave: Number(m[2]) } : { name: text, octave: null };
}

export function midiToFreq(midi, a4 = A4_DEFAULT) {
  return a4 * 2 ** ((midi - 69) / 12);
}

export function freqToMidiFloat(freq, a4 = A4_DEFAULT) {
  return 69 + 12 * Math.log2(freq / a4);
}

export function cents(freq, target) {
  return 1200 * Math.log2(freq / target);
}

/** Nearest equal-tempered note to a frequency. */
export function nearestNote(freq, a4 = A4_DEFAULT) {
  const midi = Math.round(freqToMidiFloat(freq, a4));
  const targetFreq = midiToFreq(midi, a4);
  return { midi, ...midiToName(midi), targetFreq, cents: cents(freq, targetFreq) };
}

export function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}
