// Turns raw detector readings into what the screen uses: a note, or nothing.
// Thresholds were set on two iPhone recordings of an unplugged electric guitar
// (10 plucks of the A string): at the attack the string reads confidence
// 0.80–0.94 with score 6–12; room noise reaches confidence 0.80 but score
// ≤ 3.6, and the octave-up reading at the end of a pluck scores ≤ 4.1.

import { cents, A4_DEFAULT } from './music.js?v=20';

export const CONFIDENT = 0.7; // to start showing a note…
export const MIN_SCORE = 5; // …with harmonics this far above the noise
export const KEEP = 0.55; // to keep showing it while the string rings down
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
// Voice vs string. A plucked string holds its pitch from the start; speech slides
// (measured on an iPhone recording of the owner talking while tuning: syllables
// slide 130–350 cents/s, strings ≤ 35 cents/s, even weak ones in room noise).
// So a new note is shown only after SETTLE_MS of readings that slope less than
// MAX_SLOPE and spread less than MAX_SPREAD. A note already shown is followed
// while each reading stays within FOLLOW_CENTS of the last one (turning a peg).
export const SETTLE_MS = 200;
export const MAX_SLOPE = 45; // cents per second (median of pairwise slopes)
export const MAX_SPREAD = 16; // cents, without the one reading farthest from the rest
export const FOLLOW_CENTS = 35;
// …and while the pitch over the last FOLLOW_MS moves slower than FOLLOW_SLOPE
// (about a semitone a second); faster is a voice sliding over the string.
export const FOLLOW_SLOPE = 100;
export const FOLLOW_MS = 250;
const SETTLE_GAP_MS = 150; // a gap this long in the readings restarts the settling
const SETTLE_KEEP_MS = 500; // how far back a settling note is judged
export const SETTLE_SCORE = 4.5; // readings that help a note settle (room noise scores ≤ 3.6)

/**
 * step(reading, now) → { input, quality }
 * input: null (no usable sound) or { freq, fresh } for strings.js.
 */
/** maxStableHz: the stability rule only applies up to here (string mode: 1.5 × the highest string). */
export function createReadingGate({ a4 = A4_DEFAULT, maxStableHz = Infinity } = {}) {
  let lastGood = 0;
  let held = null;
  let quality = 'Fair signal';
  const recent = []; // last readings: { freq, score, confidence }
  let follow = []; // readings of the shown note over the last FOLLOW_MS: { t, c }
  let pending = []; // a possible new note, still settling: { t, c } (c in cents from its first reading)

  function stable() {
    if (recent.length < STABLE_N) return false;
    const r = recent.slice(-STABLE_N);
    if (r.some((x) => !(x.freq > 0) || x.score < STABLE_SCORE || x.confidence < STABLE_CONF)) return false;
    const fs = r.map((x) => x.freq);
    return Math.abs(cents(Math.max(...fs), Math.min(...fs))) <= STABLE_CENTS;
  }

  function drop() {
    lastGood = 0; held = null; follow = [];
  }

  // Adds a reading to the settling note; true once it has settled like a string.
  // A stray reading far from it (an octave slip) is skipped, not a reason to start over.
  // strong: this reading alone would have been enough to show a note before.
  function settle(freq, now, strong) {
    const last = pending[pending.length - 1];
    if (last && now - last.t <= SETTLE_GAP_MS && Math.abs(cents(freq, last.f)) >= 60) {
      if (pending.length > 1) return false;
      pending = [];
    }
    if (!last || now - last.t > SETTLE_GAP_MS) pending = [];
    const c0 = pending.length ? pending[0].f : freq;
    pending.push({ t: now, f: freq, c: cents(freq, c0), strong });
    // judge the note from its start (a syllable that slides and then holds still is
    // not a string), but forget anything older than SETTLE_KEEP_MS
    while (pending.length > 2 && now - pending[1].t >= SETTLE_KEEP_MS) pending.shift();
    if (now - pending[0].t < SETTLE_MS || pending.length < 4 || !pending.some((p) => p.strong)) return false;
    const slope = slopeOf(pending);
    // spread without the one reading farthest from the median (a single slip)
    const cs = pending.map((p) => p.c).sort((a, b) => a - b);
    const med = cs[cs.length >> 1];
    if (med - cs[0] > cs[cs.length - 1] - med) cs.shift(); else cs.pop();
    const spread = cs[cs.length - 1] - cs[0];
    return Math.abs(slope) <= MAX_SLOPE && spread <= MAX_SPREAD;
  }

  // median of the pairwise slopes (cents per second) of points { t, c }
  function slopeOf(ps) {
    const s = [];
    for (let i = 0; i < ps.length; i++) {
      for (let j = i + 1; j < ps.length; j++) s.push((ps[j].c - ps[i].c) / ((ps[j].t - ps[i].t) / 1000));
    }
    s.sort((a, b) => a - b);
    return s.length ? s[s.length >> 1] : 0;
  }

  // Would following this reading make the shown note slide like a voice?
  function slides(freq, now) {
    const ps = follow.filter((p) => now - p.t <= FOLLOW_MS);
    if (!ps.length) return false;
    const ref = ps[0].f;
    const pts = ps.map((p) => ({ t: p.t, c: cents(p.f, ref) })).concat({ t: now, c: cents(freq, ref) });
    return pts.length >= 5 && Math.abs(slopeOf(pts)) > FOLLOW_SLOPE;
  }

  function reset() {
    drop();
    recent.length = 0;
    pending = [];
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
    const keep = audible && held && now - lastGood <= HOLD_MS && (confidence >= KEEP || steady) &&
      Math.abs(cents(freq, held.freq)) < FOLLOW_CENTS && !slides(freq, now);
    // readings clear of the room noise (score) help a note settle; showing it still needs a strong one
    const candidate = audible && confidence >= STABLE_CONF && score >= SETTLE_SCORE;
    const settled = !keep && candidate && settle(freq, now, enter);
    if (keep || settled) {
      if (settled) follow = [];
      follow.push({ t: now, f: freq });
      while (follow.length && now - follow[0].t > FOLLOW_MS) follow.shift();
    }
    if (keep) pending = [];
    let input;
    if (keep || settled) {
      lastGood = now;
      const fresh = !keep;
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
