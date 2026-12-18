// Harmonic detector (src/harmonic.js): same accuracy targets as Etapa 1,
// fed through the input stream like the app does.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHarmonicDetector } from '../src/harmonic.js';
import { createInputStream } from '../src/pitch.js';
import { parseNote, midiToFreq, nearestNote, cents } from '../src/music.js';

const RATES = [48000, 44100];
const W = 8192;

function rng(seed) {
  let s = seed >>> 0;
  for (let i = 0; i < 5; i++) s = (s * 1664525 + 1013904223) >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}
const gauss = (r) => Math.sqrt(-2 * Math.log(r() + 1e-12)) * Math.cos(2 * Math.PI * r());

/** Room rumble like the iPhone recording: narrow-band noise around 47 and 57 Hz. */
function rumbleGen(sr, seed) {
  const r = rng(seed);
  const res = (f0, q) => {
    const w = (2 * Math.PI * f0) / sr, alpha = Math.sin(w) / (2 * q), a0 = 1 + alpha;
    const b0 = alpha / a0, a1 = (-2 * Math.cos(w)) / a0, a2 = (1 - alpha) / a0;
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    return (x) => { const y = b0 * x - b0 * x2 - a1 * y1 - a2 * y2; x2 = x1; x1 = x; y2 = y1; y1 = y; return y; };
  };
  const r47 = res(47, 6), r57 = res(57, 6);
  return () => { const n = gauss(r); return 0.5 * r47(n) + 0.3 * r57(n); };
}

/** Generate `seconds` of signal and return the detector's reading at the end. */
function read(sr, gen, seconds = 0.4) {
  const det = createHarmonicDetector({ sampleRate: sr, windowSize: W });
  const st = createInputStream({ sampleRate: sr, windowSize: det.inputSize });
  const n = Math.round(seconds * sr);
  const block = new Float32Array(512);
  let res = null;
  for (let i = 0; i < n; i += 512) {
    for (let j = 0; j < 512; j++) block[j] = gen((i + j) / sr);
    st.push(block);
    if (st.ready && i % 2048 === 0) res = det.detect(st.window());
  }
  return st.ready ? det.detect(st.window()) : res;
}

function toneGen(f, partials, { noise = 0, seed = 1 } = {}) {
  const r = rng(seed);
  const ph = partials.map(() => r() * 2 * Math.PI);
  return (t) => {
    let v = 0;
    for (let k = 0; k < partials.length; k++) if (partials[k]) v += partials[k] * Math.sin(2 * Math.PI * f * (k + 1) * t + ph[k]);
    return 0.3 * v + (noise ? noise * gauss(r) : 0);
  };
}

const WAVES = {
  sine: [1],
  harmonics: [1, 1 / 2, 1 / 3, 1 / 4, 1 / 5, 1 / 6, 1 / 7, 1 / 8],
  weakFundamental: [0.25, 1, 0.7, 0.5, 0.3, 0.2],
};
const NOTES = ['E1', 'E2', 'A2', 'E4'];
const OFFSETS = [-12, -3, 0, 3, 8];

for (const sr of RATES) {
  for (const name of NOTES) {
    for (const [wave, partials] of Object.entries(WAVES)) {
      test(`harmonic ${sr} · ${name} · ${wave}: ≤ 1 cent, right octave`, () => {
        const target = midiToFreq(parseNote(name));
        for (const off of OFFSETS) {
          const f = target * 2 ** (off / 1200);
          for (const seed of [1, 2]) {
            const res = read(sr, toneGen(f, partials, { seed, noise: 0.005 }));
            const n = nearestNote(res.freq || 1);
            assert.equal(n.full, name, `${name} ${off}c: got ${n.full} (${res.freq.toFixed(2)} Hz)`);
            assert.ok(Math.abs(cents(res.freq, f)) <= 1, `${name} ${off}c: error ${cents(res.freq, f).toFixed(3)}`);
            assert.ok(res.confidence > 0.9, `${name} ${off}c: confidence ${res.confidence.toFixed(3)}`);
          }
        }
      });
    }
  }
}

test('harmonic: steady low rumble does not hide or replace a weak string', () => {
  for (const sr of RATES) {
    for (const name of ['E2', 'A2', 'D3', 'G3', 'B3', 'E4']) {
      const f = midiToFreq(parseNote(name));
      const r = rng(7);
      const rumble = rumbleGen(sr, 5);
      const string = toneGen(f, [0.3, 1, 0.7, 0.5, 0.35, 0.25, 0.15], { seed: 3 });
      // rumble about as strong as the string (as in the iPhone recording), plus broadband noise
      const gen = (t) => {
        const pluck = t > 1.5 ? 0.12 * string(t) : 0;
        return rumble() + pluck + 0.005 * gauss(r);
      };
      const res = read(sr, gen, 1.8);
      assert.equal(nearestNote(res.freq || 1).full, name, `${sr} ${name}: got ${res.freq.toFixed(2)} Hz`);
      assert.ok(Math.abs(cents(res.freq, f)) <= 2, `${name}: ${cents(res.freq, f).toFixed(2)} cents`);
    }
  }
});

test('harmonic: rumble and noise alone stay low', () => {
  for (const sr of RATES) {
    const r = rng(11);
    const rumble = rumbleGen(sr, 9);
    const gen = () => rumble() + 0.005 * gauss(r);
    const res = read(sr, gen, 2);
    assert.ok(res.confidence < 0.6, `confidence ${res.confidence.toFixed(3)} at ${res.freq.toFixed(1)} Hz`);
  }
});

// A string plucked a fifth of the way along has almost no 5th and 10th
// harmonics; the 3rd, 6th, 9th… must not be taken for a note of their own.
for (const sr of RATES) {
  test(`harmonic ${sr} · E4 without its 5th harmonic is still E4`, () => {
    const f = midiToFreq(parseNote('E4'));
    const partials = [0.35, 0.54, 0.37, 0.29, 0.02, 0.2, 0.17, 0.15, 0.14, 0.01, 0.12, 0.11];
    for (const seed of [1, 2, 3]) {
      const res = read(sr, toneGen(f, partials, { seed, noise: 0.01 }));
      assert.equal(nearestNote(res.freq || 1).full, 'E4', `seed ${seed}: got ${res.freq.toFixed(1)} Hz`);
      assert.ok(Math.abs(cents(res.freq, f)) <= 1.5, `seed ${seed}: error ${cents(res.freq, f).toFixed(2)}`);
    }
  });
}

// Rumble right at A2/2 (55 Hz) must not turn a weak A2 into A1.
test('harmonic · A2 over a 55 Hz rumble is not read as A1', () => {
  const sr = 48000;
  const f = midiToFreq(parseNote('A2'));
  for (const seed of [1, 2, 3, 4]) {
    const r = rng(seed + 10);
    const w = (2 * Math.PI * 55) / sr, q = 8, alpha = Math.sin(w) / (2 * q), a0 = 1 + alpha;
    const b0 = alpha / a0, a1 = (-2 * Math.cos(w)) / a0, a2 = (1 - alpha) / a0;
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    const hum = () => { const x = gauss(r); const y = b0 * x - b0 * x2 - a1 * y1 - a2 * y2; x2 = x1; x1 = x; y2 = y1; y1 = y; return y; };
    const tone = toneGen(f, [0.3, 1, 0.8, 0.6, 0.4, 0.3, 0.2, 0.15], { seed, noise: 0.004 });
    const res = read(sr, (t) => 0.08 * tone(t) + 0.03 * hum());
    if (res.confidence >= 0.7) assert.equal(nearestNote(res.freq).full, 'A2', `seed ${seed}: got ${res.freq.toFixed(1)} Hz at confidence ${res.confidence.toFixed(2)}`);
  }
});

// Low bass strings through a phone mic: almost no fundamental, harmonics packed close together.
function bassPluck(f0, sr, seconds) {
  const x = new Float32Array(Math.round(sr * seconds));
  for (let i = 0; i < x.length; i++) {
    const t = i / sr;
    let v = 0;
    for (let h = 1; h <= 12; h++) v += ((h === 1 ? 0.12 : 1) / h ** 0.9) * (h % 5 === 0 ? 0.3 : 1) * Math.sin(2 * Math.PI * f0 * h * t) * Math.exp(-t * (1 + 0.25 * h) / 2.4);
    x[i] = 0.06 * v;
  }
  return x;
}
for (const [note, c] of [['B0', -15], ['B0', 0], ['A0', 0], ['E1', 9]]) {
  test(`bass ${note} ${c} cents, weak fundamental: read as ${note}, not a harmonic`, () => {
    const sr = 48000, f0 = midiToFreq(parseNote(note)) * 2 ** (c / 1200);
    const x = bassPluck(f0, sr, 2.2);
    const det = createHarmonicDetector({ sampleRate: sr });
    const st = createInputStream({ sampleRate: sr, windowSize: det.inputSize });
    const errs = [];
    for (let i = 0; i + 512 <= x.length; i += 512) {
      st.push(x.subarray(i, i + 512));
      if (!st.ready || i < sr * 0.4 || (i / 512) % 3) continue;
      const r = det.detect(st.window());
      if (r.confidence >= 0.5) errs.push(cents(r.freq, f0));
    }
    assert.ok(errs.length >= 20, `only ${errs.length} confident readings`);
    errs.sort((a, b) => a - b);
    assert.ok(Math.abs(errs[errs.length >> 1]) < 2, `median error ${errs[errs.length >> 1]}`);
  });
}
