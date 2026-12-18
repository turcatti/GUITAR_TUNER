import test from 'node:test';
import assert from 'node:assert/strict';
import { createStringTuner, texts, CONFIRM_MS, ATTACK_MS } from '../src/strings.js';

const STD = ['E2', 'A2', 'D3', 'G3', 'B3', 'E4'];
const F = { E2: 82.4069, A2: 110, D3: 146.8324, G3: 195.9977, B3: 246.9417, E4: 329.6276 };
const detune = (f, c) => f * 2 ** (c / 1200);

/** Feed a steady note every 33 ms from t0 for ms; returns [last view, t]. */
function play(tuner, freq, t0, ms, centsFn = () => 0, fresh = true) {
  let v, t = t0, first = fresh;
  for (; t < t0 + ms; t += 33) {
    v = tuner.update({ freq: detune(freq, centsFn(t - t0)), fresh: first }, t);
    first = false;
  }
  return [v, t];
}
function silence(tuner, t0, ms) {
  let v, t = t0;
  for (; t < t0 + ms; t += 33) v = tuner.update(null, t);
  return [v, t];
}

test('Auto picks the nearest string on a new note', () => {
  const tu = createStringTuner({ notes: STD });
  const v = tu.update({ freq: detune(F.D3, -20), fresh: true }, 0);
  assert.equal(v.cur, 2);
  assert.ok(Math.abs(v.cents + 20) < 0.01);
  assert.equal(texts(STD, v).verdict, 'Tighten more');
  assert.equal(texts(STD, v).chip, 'String 4 · D3');
});

test('verdict texts follow SPEC section 6', () => {
  const tu = createStringTuner({ notes: STD });
  const at = (c) => texts(STD, tu.update({ freq: detune(F.A2, c), fresh: true }, 0)).verdict;
  assert.equal(at(-16), 'Tighten more');
  assert.equal(at(16), 'Loosen more');
  assert.equal(at(-10), 'Tighten a little');
  assert.equal(at(10), 'Loosen a little');
  assert.equal(at(-5), 'Almost there');
  assert.equal(at(2), 'Hold it…');
  const s = texts(STD, tu.update(null, 100));
  assert.deepEqual(s, { chip: 'No string', verdict: 'Listening…', detail: 'Play an open string near the mic' });
});

test('after the attack, a note held in tune for 0.8 s confirms the string, then Auto advances', () => {
  const tu = createStringTuner({ notes: STD });
  let [v, t] = play(tu, F.E2, 0, ATTACK_MS + CONFIRM_MS - 100);
  assert.equal(v.done[0], false);
  assert.ok(v.confirming && v.progress > 0.8);
  [v, t] = play(tu, F.E2, t, 200, () => 0, false);
  assert.equal(v.done[0], true);
  const tx = texts(STD, v);
  assert.equal(tx.verdict, 'In tune');
  assert.equal(tx.detail, 'Next: String 5 · A2');
  // the E string keeps ringing: the tuner keeps reading it, live
  [v, t] = play(tu, F.E2, t, 1500, () => -1, false);
  assert.equal(v.cur, 0);
  assert.equal(v.silent, false);
  assert.equal(texts(STD, v).verdict, 'In tune');
  // the note ends: Auto moves to A
  [v, t] = silence(tu, t, 100);
  assert.equal(v.cur, 1);
  assert.equal(v.silent, true);
  // a new pluck of A is read against A
  [v, t] = play(tu, F.A2, t + 300, 100, () => -12);
  assert.equal(v.cur, 1);
  assert.equal(texts(STD, v).verdict, 'Tighten a little');
});

test('after a tick, playing the next string moves to it at once', () => {
  const tu = createStringTuner({ notes: STD });
  let [v, t] = play(tu, F.E2, 0, ATTACK_MS + CONFIRM_MS + 200);
  assert.equal(v.done[0], true);
  [v, t] = play(tu, F.A2, t, 100, () => -8);
  assert.equal(v.cur, 1);
  assert.equal(texts(STD, v).verdict, 'Tighten a little');
});

test('a ticked string re-checked out of tune shows directions and loses its tick only if it stays out', () => {
  const tu = createStringTuner({ notes: STD });
  let [v, t] = play(tu, F.E2, 0, ATTACK_MS + CONFIRM_MS + 200);
  assert.equal(v.done[0], true);
  [v, t] = silence(tu, t, 100);
  // plucked again 4 cents flat: directions, tick kept
  [v, t] = play(tu, F.E2, t + 300, 2000, () => -4);
  assert.equal(v.cur, 0);
  assert.equal(texts(STD, v).verdict, 'Almost there');
  assert.equal(v.done[0], true);
  // plucked again 10 cents flat: the tick goes after 0.8 s
  [v, t] = play(tu, F.E2, t + 300, ATTACK_MS + 400, () => -10);
  assert.equal(v.done[0], true);
  [v, t] = play(tu, F.E2, t, 700, () => -10, false);
  assert.equal(v.done[0], false);
  assert.equal(texts(STD, v).verdict, 'Tighten a little');
});

test('leaving the ±3 band resets the ring', () => {
  const tu = createStringTuner({ notes: STD });
  let [v, t] = play(tu, F.A2, 0, ATTACK_MS + 500);
  assert.ok(v.progress > 0.5);
  [v, t] = play(tu, F.A2, t, 600, () => 10, false);
  assert.equal(v.progress, 0);
  assert.equal(v.done[1], false);
});

test('jitter around the target does not confirm a string that only passes through zero', () => {
  const tu = createStringTuner({ notes: STD });
  const [v] = play(tu, F.G3, 0, 3000, (t) => (Math.floor(t / 300) % 2 ? 8 : -8));
  assert.equal(v.done[3], false);
});

test('a brief harmonic reading does not switch strings (needs 150 ms)', () => {
  const tu = createStringTuner({ notes: STD });
  let [v, t] = play(tu, F.A2, 0, 300, () => -10);
  assert.equal(v.cur, 1);
  // 2 frames (66 ms) reading the octave (A3 → nearest G3/B3) then back
  v = tu.update({ freq: 220, fresh: false }, t); t += 33;
  v = tu.update({ freq: 220, fresh: false }, t); t += 33;
  assert.equal(v.cur, 1);
  [v, t] = play(tu, F.A2, t, 100, () => -10, false);
  assert.equal(v.cur, 1);
  // a sustained change does switch
  for (let k = 0; k < 8; k++, t += 33) v = tu.update({ freq: F.B3, fresh: false }, t);
  assert.equal(v.cur, 4);
});

test('tuning all six strings ends in All in tune', () => {
  const tu = createStringTuner({ notes: STD });
  let v, t = 0;
  for (const note of STD) {
    [v, t] = play(tu, F[note], t, 1600, (dt) => -20 * Math.max(0, 1 - dt / 600));
    [v, t] = silence(tu, t, 400);
  }
  assert.deepEqual(v.done, [true, true, true, true, true, true]);
  assert.equal(v.complete, true);
  assert.deepEqual(texts(STD, v), { chip: 'All strings', verdict: 'All in tune', detail: 'Ready to play' });
});

test('display smoothing ignores changes under 0.5 cent', () => {
  const tu = createStringTuner({ notes: STD });
  let v = tu.update({ freq: detune(F.D3, -10), fresh: true }, 0);
  v = tu.update({ freq: detune(F.D3, -10.4), fresh: false }, 33);
  assert.ok(Math.abs(v.cents + 10) < 1e-3);
  v = tu.update({ freq: detune(F.D3, -14), fresh: false }, 66);
  assert.ok(v.cents < -10.5 && v.cents > -14);
});

test('gate: the same reading seen on several frames counts once', async () => {
  const { createReadingGate } = await import('../src/gate.js');
  const g = createReadingGate({ maxStableHz: 500 });
  // weak but steady reading: only stability can let it in, and that needs 3 different readings
  const r = { freq: 146.8, confidence: 0.45, score: 8, rms: 0.01, db: -40 };
  for (let k = 0; k < 6; k++) assert.equal(g.step(r, k * 16).input, null, `frame ${k}`);
  let res;
  for (let k = 0; k < 9; k++) res = g.step({ ...r, freq: 146.8 + k * 0.01 }, 100 + k * 33);
  assert.ok(res.input, 'different steady readings are accepted once settled');
  const rep = { ...r, freq: 146.9 };
  const a = g.step(rep, 410), b = g.step(rep, 426);
  assert.equal(b.input.weight, 0, 'a repeated reading carries no weight');
  assert.equal(b.input.fresh, false);
});

test('gate: speech-like gliding pitch is not shown, a steady string is (after ~200 ms)', async () => {
  const { createReadingGate } = await import('../src/gate.js');
  const g = createReadingGate({ maxStableHz: 500 });
  const rd = (freq) => ({ freq, confidence: 0.95, score: 12, db: -40 });
  // a syllable sliding 250 cents/s for 400 ms
  for (let k = 0; k < 12; k++) {
    assert.equal(g.step(rd(120 * 2 ** (-(k * 33) * 0.25 / 1200)), k * 33).input, null, `voice frame ${k}`);
  }
  // a string: nothing for the first readings, then shown, fresh once
  let t = 1000, first = null;
  for (let k = 0; k < 10; k++, t += 33) {
    const out = g.step(rd(110 * (1 + (k % 2 ? 0.001 : -0.001))), t).input;
    if (out && first === null) { first = k; assert.equal(out.fresh, true); }
  }
  assert.ok(first !== null && first * 33 >= 200 && first * 33 <= 260, `shown after ${first * 33} ms`);
});

test('gate: a shown note follows a peg being turned (up to ~1 semitone a second)', async () => {
  const { createReadingGate } = await import('../src/gate.js');
  const g = createReadingGate({ maxStableHz: 500 });
  const rd = (freq) => ({ freq, confidence: 0.95, score: 12, db: -40 });
  let t = 0, out;
  for (let k = 0; k < 10; k++, t += 33) out = g.step(rd(110), t).input;
  assert.ok(out);
  // then the pitch rises 80 cents/s for 1 s: stays shown, never a new note
  for (let k = 1; k <= 30; k++, t += 33) {
    out = g.step(rd(110 * 2 ** (k * 33 * 0.08 / 1200)), t).input;
    assert.ok(out && !out.fresh && out.weight > 0, `frame ${k}`);
  }
});
