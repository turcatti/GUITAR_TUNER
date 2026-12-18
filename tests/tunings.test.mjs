import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BUILT_IN, INSTRUMENTS, loadSettings, saveSettings, currentTuning, favorites, favoriteIds,
  toggleFavorite, tuningsFor, shortNotes, standardNotes, midiNotes,
} from '../src/tunings.js';
import { parseNote, midiToFreq } from '../src/music.js';
import { createStringTuner, texts } from '../src/strings.js';
import { createChromaticTuner, chromaticTexts } from '../src/chromatic.js';

const mem = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)) }; };

test('every tuning of SPEC 9 parses, has the right string count, goes thick to thin', () => {
  for (const [inst, info] of Object.entries(INSTRUMENTS)) {
    for (const n of info.strings) {
      const list = BUILT_IN[`${inst}-${n}`];
      assert.ok(list && list.length, `${inst}-${n}`);
      assert.equal(list[0].id, 'std');
      for (const t of list) {
        assert.equal(t.notes.length, n, `${inst}-${n} ${t.name}`);
        const m = t.notes.map(parseNote);
        assert.ok(m.every((x) => x !== null), t.name);
        for (let i = 1; i < n; i++) assert.ok(m[i] > m[i - 1], `${t.name} rises`);
      }
    }
  }
  assert.equal(shortNotes(BUILT_IN['guitar-6'][1].notes), 'E♭ A♭ D♭ G♭ B♭ E♭');
});

test('settings: defaults, bad data, round trip', () => {
  const st = mem();
  const s = loadSettings(st);
  assert.equal(s.inst, 'guitar'); assert.equal(s.n, 6); assert.equal(s.a4, 440); assert.equal(s.detect, 'auto');
  assert.deepEqual(favorites(s).map((t) => t.name), ['Standard', 'Half step down', 'Drop D', 'Open G']);
  st.setItem('tuner.settings.v1', '{not json');
  assert.equal(loadSettings(st).n, 6);
  st.setItem('tuner.settings.v1', JSON.stringify({ inst: 'bass', n: 9, a4: 999, detect: 'x', custom: [{ id: 'c1', notes: ['Q9'] }, 5] }));
  const b = loadSettings(st);
  assert.equal(b.inst, 'bass'); assert.equal(b.n, 4); assert.equal(b.a4, 466); assert.equal(b.detect, 'auto'); assert.equal(b.custom.length, 0);
  assert.equal(currentTuning({ ...b, tuning: 'nope' }).name, 'Standard');
  const throwing = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('full'); } };
  assert.equal(loadSettings(throwing).n, 6);
  saveSettings(s, throwing); // must not throw
});

test('custom tuning survives a reload, with its favorite', () => {
  const st = mem();
  const s = loadSettings(st);
  const std = standardNotes('guitar', 6).map(parseNote);
  std[0] -= 2;
  s.custom.push({ id: 'cx', name: 'Mine', inst: 'guitar', n: 6, notes: midiNotes(std) });
  toggleFavorite(s, 'cx');
  s.tuning = 'cx';
  saveSettings(s, st);
  const r = loadSettings(st);
  assert.equal(currentTuning(r).name, 'Mine');
  assert.deepEqual(currentTuning(r).notes, ['D2', 'A2', 'D3', 'G3', 'B3', 'E4']);
  assert.ok(favoriteIds(r).includes('cx'));
  assert.equal(tuningsFor(r, 'bass', 4).some((t) => t.id === 'cx'), false);
  toggleFavorite(r, 'std');
  assert.ok(!favoriteIds(r).includes('std'));
});

test('Drop D: the 6th string is measured against D2', () => {
  const s = loadSettings(mem());
  s.tuning = 'dropd';
  const notes = currentTuning(s).notes;
  const t = createStringTuner({ notes, a4: 440 });
  let v;
  for (let i = 0, now = 0; i < 40; i++, now += 33) v = t.update({ freq: midiToFreq(parseNote('D2')), fresh: i === 0 }, now);
  assert.equal(v.cur, 0);
  assert.ok(v.done[0]);
  assert.equal(texts(notes, v).chip, 'String 6 · D2');
});

test('manual: stays on the chosen string, no advance, silent text', () => {
  const notes = standardNotes('guitar', 6);
  const t = createStringTuner({ notes, a4: 440 });
  t.lock(1); // A2
  let v = t.update(null, 0);
  assert.equal(texts(notes, v).detail, 'Play string 5 · A2');
  for (let i = 0, now = 0; i < 10; i++, now += 33) v = t.update({ freq: 82.41, fresh: i === 0 }, now); // play E2
  assert.equal(v.cur, 1);
  assert.ok(v.cents < -400);
  for (let i = 0, now = 1000; i < 40; i++, now += 33) v = t.update({ freq: 110, fresh: i === 0 }, now);
  assert.ok(v.done[1]);
  v = t.update(null, 3000);
  assert.equal(v.cur, 1, 'no advance in manual');
  t.setManual(false);
  for (let i = 0, now = 4000; i < 10; i++, now += 33) v = t.update({ freq: 82.41, fresh: i === 0 }, now);
  assert.equal(v.cur, 0, 'auto again');
});

test('A4 = 432 moves the targets', () => {
  const t = createStringTuner({ notes: standardNotes('guitar', 6), a4: 432 });
  const v = t.update({ freq: 108, fresh: true }, 0);
  assert.equal(v.cur, 1);
  assert.ok(Math.abs(v.cents) < 0.5);
});

test('chromatic: nearest note with sharps, hysteresis, texts', () => {
  const c = createChromaticTuner({ a4: 440 });
  let v = c.update({ freq: 234.2, fresh: true }, 0);
  assert.equal(v.name, 'A♯'); assert.equal(v.octave, 3);
  assert.equal(v.target.toFixed(1), '233.1');
  assert.equal(chromaticTexts(v).verdict, 'Loosen a little');
  // 55 cents above A♯3 is nearer B3, but within the hysteresis: stays A♯
  v = c.update({ freq: 233.08 * 2 ** (55 / 1200), fresh: false }, 33);
  assert.equal(v.name, 'A♯');
  v = c.update({ freq: 233.08 * 2 ** (65 / 1200), fresh: false }, 66);
  assert.equal(v.name, 'B');
  assert.equal(chromaticTexts(c.update(null, 100)).verdict, 'Listening…');
  assert.equal(chromaticTexts(c.update({ freq: 440, fresh: true }, 200)).verdict, 'In tune');
});
