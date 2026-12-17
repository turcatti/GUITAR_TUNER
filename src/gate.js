// Turns raw detector readings into what the screen uses: a note, or nothing.
// Thresholds were set on two iPhone recordings of an unplugged electric guitar
// (10 plucks of the A string): at the attack the string reads confidence
// 0.80–0.94 with score 6–12; room noise reaches confidence 0.80 but score
// ≤ 3.6, and the octave-up reading at the end of a pluck scores ≤ 4.1.

import { nearestNote, cents, A4_DEFAULT } from './music.js?v=12';

export const CONFIDENT = 0.7; // to start showing a note…
export const MIN_SCORE = 5; // …with harmonics this far above the noise
export const KEEP = 0.55; // to keep showing it while the string rings down (same note, within 35 cents of where it started)
export const MIN_DB = -75; // only true silence; confidence does the real gating
// Reading weight from confidence. Measured error (synthetic strings in the
// recorded room noise): conf ≥ 0.8 ≈ 1 cent rms, 0.75 ≈ 2, 0.7 ≈ 3, below 0.65: 4–10.
export const WEIGHT_FROM = 0.6;
export const WEIGHT_FULL = 0.8;
export const GOOD_CONF = 0.9; // with a score ≥ 2 × MIN_SCORE: "Good signal", else "Fair signal"
// A weak string (≈6 dB above the room) can give a clear spectral score but a
// low time-domain confidence. It still counts when the last STABLE_N readings
// agree within STABLE_CENTS, each with a score ≥ STABLE_SCORE.
export const STABLE_N = 3;
export const STABLE_CENTS = 15;
export const STABLE_SCORE = 6;
export const STABLE_CONF = 0.35;
export const STABLE_WEIGHT = 0.15; // how much such readings move the ruler
export const HOLD_MS = 300; // keep the last reading this long before showing "Play a string"

/**
 * step(reading, now) → { input, quality }
 * input: null (no usable sound) or { freq, fresh } for strings.js.
 */
/** maxStableHz: the stability rule only applies up to here (string mode: 1.5 × the highest string). */
export function createReadingGate({ a4 = A4_DEFAULT, maxStableHz = Infinity } = {}) {
  let lastGood = 0;
  let heldFreq = 0; // frequency when the current note started showing
  let heldMidi = -1;
  let held = null;
  let quality = 'Fair signal';
  const recent = []; // last readings: { freq, score, confidence }

  function stable() {
    if (recent.length < STABLE_N) return false;
    const r = recent.slice(-STABLE_N);
    if (r.some((x) => !(x.freq > 0) || x.score < STABLE_SCORE || x.confidence < STABLE_CONF)) return false;
    const fs = r.map((x) => x.freq);
    return Math.abs(cents(Math.max(...fs), Math.min(...fs))) <= STABLE_CENTS;
  }

  function drop() {
    lastGood = 0; heldFreq = 0; heldMidi = -1; held = null;
  }

  function reset() {
    drop();
    recent.length = 0;
    prevReading = null; prevInput = null;
  }

  let prevReading = null, prevInput = null;

  function step(reading, now) {
    // The screen asks every frame (60/s) but readings arrive ~30/s: a repeated
    // reading adds nothing (no stability, no weight), it only keeps time going.
    if (reading && reading === prevReading) {
      return { input: prevInput && { freq: prevInput.freq, fresh: false, weight: 0 }, quality };
    }
    prevReading = reading;
    const out = stepNew(reading, now);
    prevInput = out.input;
    return out;
  }

  function stepNew(reading, now) {
    const { freq = 0, confidence = 0, db = -Infinity, score = 0, warmup = false } = reading || {};
    const audible = freq > 0 && db > MIN_DB && !warmup;
    if (reading) { recent.push({ freq, score, confidence }); if (recent.length > STABLE_N) recent.shift(); }
    const steady = audible && freq <= maxStableHz && stable();
    const enter = audible && ((confidence >= CONFIDENT && score >= MIN_SCORE) || steady);
    const keep = audible && heldFreq > 0 && now - lastGood <= HOLD_MS && (confidence >= KEEP || steady) &&
      Math.abs(cents(freq, heldFreq)) < 35 && nearestNote(freq, a4).midi === heldMidi;
    let input;
    if (enter || keep) {
      lastGood = now;
      const fresh = enter && !keep;
      if (fresh) { heldFreq = freq; heldMidi = nearestNote(freq, a4).midi; }
      quality = confidence >= GOOD_CONF && score >= 2 * MIN_SCORE ? 'Good signal' : 'Fair signal';
      let w = Math.min(1, Math.max(0, (confidence - WEIGHT_FROM) / (WEIGHT_FULL - WEIGHT_FROM))) ** 2;
      if (steady) w = Math.max(w, STABLE_WEIGHT);
      input = held = { freq, fresh, weight: w };
    } else if (held && now - lastGood <= HOLD_MS) {
      input = { freq: held.freq, fresh: false, weight: 0 }; // brief dropout: hold the last reading
    } else {
      drop();
      input = null;
    }
    return { input, quality };
  }

  return { step, reset, setA4(v) { a4 = v; } };
}
