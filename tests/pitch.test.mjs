// Etapa 1 — testes do motor de pitch com tons gerados.
// Rodar: node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDetector } from '../src/pitch.js';
import { parseNote, midiToFreq, nearestNote, cents, midiToName } from '../src/music.js';

const RATES = [48000, 44100];
const N = 4096;

// deterministic PRNG so failures are reproducible
function rng(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

/** partials: array of amplitudes for harmonics 1, 2, 3… */
function tone(freq, sr, partials, { noise = 0, seed = 1, phaseOffset = 0 } = {}) {
  const r = rng(seed);
  const phases = partials.map(() => r() * 2 * Math.PI);
  const out = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const t = (i + phaseOffset) / sr;
    let v = 0;
    for (let k = 0; k < partials.length; k++) {
      if (partials[k]) v += partials[k] * Math.sin(2 * Math.PI * freq * (k + 1) * t + phases[k]);
    }
    out[i] = 0.3 * v + (noise ? noise * (r() * 2 - 1) : 0);
  }
  return out;
}

const WAVES = {
  sine: [1],
  // string-like: harmonics falling off as 1/k
  harmonics: [1, 1 / 2, 1 / 3, 1 / 4, 1 / 5, 1 / 6, 1 / 7, 1 / 8],
  // weak fundamental, strong 2nd harmonic (typical of low strings through a phone mic)
  weakFundamental: [0.25, 1, 0.7, 0.5, 0.3, 0.2],
};

const NOTES = [
  ['E1', 41.2],
  ['E2', 82.41],
  ['A2', 110],
  ['E4', 329.63],
];
const OFFSETS = [-12, -3, 0, 3, 8];

for (const sr of RATES) {
  const det = createDetector({ sampleRate: sr, windowSize: N });
  for (const [name, nominal] of NOTES) {
    const midi = parseNote(name);
    const target = midiToFreq(midi);
    assert.ok(Math.abs(target - nominal) < 0.01, `${name} target ${target}`);
    for (const [waveName, partials] of Object.entries(WAVES)) {
      test(`${sr} Hz · ${name} · ${waveName}: error ≤ 1 cent, right octave`, () => {
        for (const off of OFFSETS) {
          const f = target * 2 ** (off / 1200);
          for (const seed of [1, 2, 3]) {
            const buf = tone(f, sr, partials, { seed, noise: 0.01 });
            const { freq, confidence } = det.detect(buf);
            assert.ok(freq > 0, `no pitch for ${name} ${off}c`);
            const err = cents(freq, f);
            const note = nearestNote(freq);
            assert.equal(note.full, name, `octave/note: got ${note.full} (${freq.toFixed(2)} Hz) for ${name} ${off}c`);
            assert.ok(Math.abs(err) <= 1, `${name} ${off}c: error ${err.toFixed(3)} cents`);
            assert.ok(Math.abs(note.cents - off) <= 1, `${name}: reported ${note.cents.toFixed(2)} vs ${off}`);
            assert.ok(confidence > 0.8, `confidence ${confidence}`);
          }
        }
      });
    }
  }

  test(`${sr} Hz · range edges 30 Hz and 1200 Hz`, () => {
    for (const f of [31, 1150]) {
      const { freq } = det.detect(tone(f, sr, WAVES.harmonics.slice(0, 3)));
      assert.ok(Math.abs(cents(freq, f)) <= 1, `${f} Hz → ${freq}`);
    }
  });

  test(`${sr} Hz · silence and noise give no confident pitch`, () => {
    const silent = new Float32Array(N);
    assert.equal(det.detect(silent).freq, 0);
    const r = rng(9);
    const noise = Float32Array.from({ length: N }, () => 0.2 * (r() * 2 - 1));
    const res = det.detect(noise);
    assert.ok(res.confidence < 0.8, `noise confidence ${res.confidence}`);
  });
}

test('music.js: names, frequencies and A4 reference', () => {
  assert.equal(parseNote('A4'), 69);
  assert.equal(parseNote('C4'), 60);
  assert.equal(parseNote('E♭2'), parseNote('D♯2'));
  assert.equal(parseNote('B0'), 23);
  assert.equal(midiToName(70).full, 'A♯4');
  assert.ok(Math.abs(midiToFreq(parseNote('A♯3')) - 233.08) < 0.01);
  assert.equal(midiToFreq(69, 432), 432);
  const n = nearestNote(109.2);
  assert.equal(n.full, 'A2');
  assert.ok(Math.abs(n.cents - -12.6) < 0.1);
});

// Plucked-string model: decaying partials (higher ones decay faster), optional
// inharmonicity B, weak or missing fundamental, background noise.
function pluck(f, sr, { B = 0, fund = 1, noise = 0.003, seed = 1, start = 0.02, decay = 0.6 } = {}) {
  const r = rng(seed + 1000);
  const K = 12;
  const amps = Array.from({ length: K }, (_, k) => (k === 0 ? fund : 1 / (k + 1)) * (0.7 + 0.6 * r()));
  const ph = amps.map(() => r() * 2 * Math.PI);
  const out = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const t = start + i / sr;
    let v = 0;
    for (let k = 1; k <= K; k++) {
      const fk = k * f * Math.sqrt(1 + B * k * k);
      if (fk > sr / 2) continue;
      v += amps[k - 1] * Math.exp(-t * decay * (1 + k * 0.3)) * Math.sin(2 * Math.PI * fk * t + ph[k - 1]);
    }
    out[i] = 0.3 * v + noise * (r() * 2 - 1);
  }
  return out;
}

const CONFIDENT = 0.95;

test('plucked strings: every confident reading names the right note (no octave errors)', () => {
  const notes = ['B0', 'E1', 'A1', 'D2', 'G2', 'C3', 'E2', 'A2', 'D3', 'G3', 'B3', 'E4', 'F♯1', 'C2'];
  let confident = 0;
  for (const sr of RATES) {
    const det = createDetector({ sampleRate: sr, windowSize: N });
    for (const n of notes) {
      const f = midiToFreq(parseNote(n));
      for (const fund of [1, 0.3, 0.1, 0])
        for (const B of [0, 0.0003])
          for (const start of [0.02, 0.5, 1.5])
            for (const noise of [0.003, 0.02]) {
              const res = det.detect(pluck(f, sr, { B, fund, start, noise }));
              if (res.confidence < CONFIDENT) continue;
              confident++;
              const got = nearestNote(res.freq).full;
              assert.equal(got, n, `${sr} ${n} fund=${fund} B=${B} t=${start}: got ${got} (${res.freq.toFixed(2)} Hz, conf ${res.confidence.toFixed(3)})`);
            }
    }
  }
  assert.ok(confident > 1000, `only ${confident} confident readings`);
});
