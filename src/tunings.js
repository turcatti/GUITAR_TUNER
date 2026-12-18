// Tunings of SPEC section 9 (thickest string first; the octaves set the target
// frequencies) and the settings kept in localStorage (SPEC 3).

import { parseNote, midiToName, splitNote, A4_DEFAULT, A4_MIN, A4_MAX } from './music.js?v=17';

export const INSTRUMENTS = {
  guitar: { label: 'Guitar', strings: [6, 7, 8] },
  bass: { label: 'Bass', strings: [4, 5, 6] },
};

const T = (group, id, name, notes) => ({ group, id, name, notes: notes.split(' ') });

export const BUILT_IN = {
  'guitar-6': [
    T('Standard', 'std', 'Standard', 'E2 A2 D3 G3 B3 E4'),
    T('Standard', 'eb', 'Half step down', 'E♭2 A♭2 D♭3 G♭3 B♭3 E♭4'),
    T('Drop', 'dropd', 'Drop D', 'D2 A2 D3 G3 B3 E4'),
    T('Drop', 'dropcs', 'Drop C♯', 'C♯2 G♯2 C♯3 F♯3 A♯3 D♯4'),
    T('Drop', 'dropc', 'Drop C', 'C2 G2 C3 F3 A3 D4'),
    T('Open', 'openg', 'Open G', 'D2 G2 D3 G3 B3 D4'),
    T('Open', 'opend', 'Open D', 'D2 A2 D3 F♯3 A3 D4'),
    T('Open', 'dadgad', 'DADGAD', 'D2 A2 D3 G3 A3 D4'),
  ],
  'guitar-7': [
    T('Standard', 'std', 'Standard', 'B1 E2 A2 D3 G3 B3 E4'),
    T('Standard', 'eb', 'Half step down', 'B♭1 E♭2 A♭2 D♭3 G♭3 B♭3 E♭4'),
    T('Drop', 'dropa', 'Drop A', 'A1 E2 A2 D3 G3 B3 E4'),
  ],
  'guitar-8': [
    T('Standard', 'std', 'Standard', 'F♯1 B1 E2 A2 D3 G3 B3 E4'),
    T('Drop', 'drope', 'Drop E', 'E1 B1 E2 A2 D3 G3 B3 E4'),
  ],
  'bass-4': [
    T('Standard', 'std', 'Standard', 'E1 A1 D2 G2'),
    T('Standard', 'eb', 'Half step down', 'E♭1 A♭1 D♭2 G♭2'),
    T('Drop', 'dropd', 'Drop D', 'D1 A1 D2 G2'),
  ],
  'bass-5': [
    T('Standard', 'std', 'Standard', 'B0 E1 A1 D2 G2'),
    T('Drop', 'dropa', 'Drop A', 'A0 E1 A1 D2 G2'),
  ],
  'bass-6': [
    T('Standard', 'std', 'Standard', 'B0 E1 A1 D2 G2 C3'),
  ],
};

// SPEC 9: "Favorites by default: Standard, Half step down, Drop D, Open G" (6-string
// guitar). The SPEC does not say for the other instruments: all their tunings
// (two or three each) start as favorites.
const DEFAULT_FAVS = { 'guitar-6': ['std', 'eb', 'dropd', 'openg'] };

export const configKey = (inst, n) => `${inst}-${n}`;

/** "E A D G B E" from ['E2', 'A2', …]. */
export const shortNotes = (notes) => notes.map((x) => splitNote(x).name).join(' ');

// ---------- settings ----------
const KEY = 'tuner.settings.v1';

function defaults() {
  return {
    inst: 'guitar', n: 6, tuning: 'std', a4: A4_DEFAULT, detect: 'auto', chromatic: false,
    favs: {}, // config key → tuning ids (missing key: DEFAULT_FAVS / all built-ins)
    custom: [], // { id, name, inst, n, notes }
  };
}

function valid(s) {
  const d = defaults();
  const out = { ...d, ...(s && typeof s === 'object' ? s : {}) };
  if (!INSTRUMENTS[out.inst]) out.inst = d.inst;
  if (!INSTRUMENTS[out.inst].strings.includes(out.n)) out.n = INSTRUMENTS[out.inst].strings[0];
  out.a4 = Math.round(Math.min(A4_MAX, Math.max(A4_MIN, Number(out.a4) || A4_DEFAULT)));
  if (out.detect !== 'manual') out.detect = 'auto';
  out.chromatic = out.chromatic === true;
  if (!out.favs || typeof out.favs !== 'object') out.favs = {};
  out.custom = Array.isArray(out.custom)
    ? out.custom.filter((c) => c && typeof c.id === 'string' && Array.isArray(c.notes) && c.notes.every((x) => parseNote(x) !== null))
    : [];
  return out;
}

export function loadSettings(storage = globalThis.localStorage) {
  try { return valid(JSON.parse(storage.getItem(KEY))); } catch { return valid(null); }
}

export function saveSettings(s, storage = globalThis.localStorage) {
  try { storage.setItem(KEY, JSON.stringify(s)); } catch { /* private mode or full: keep working */ }
}

/** All tunings for the instrument of s: built-in, then its custom ones (group 'Custom'). */
export function tuningsFor(s, inst = s.inst, n = s.n) {
  const own = s.custom.filter((c) => c.inst === inst && c.n === n)
    .map((c) => ({ group: 'Custom', id: c.id, name: c.name, notes: c.notes }));
  return [...(BUILT_IN[configKey(inst, n)] || []), ...own];
}

/** The chosen tuning (falls back to Standard). */
export function currentTuning(s) {
  const list = tuningsFor(s);
  return list.find((t) => t.id === s.tuning) || list[0];
}

export function favoriteIds(s, inst = s.inst, n = s.n) {
  const k = configKey(inst, n);
  if (Array.isArray(s.favs[k])) return s.favs[k];
  return DEFAULT_FAVS[k] || (BUILT_IN[k] || []).map((t) => t.id);
}

export function favorites(s) {
  const ids = favoriteIds(s);
  return tuningsFor(s).filter((t) => ids.includes(t.id));
}

export function toggleFavorite(s, id) {
  const k = configKey(s.inst, s.n);
  const ids = favoriteIds(s);
  s.favs = { ...s.favs, [k]: ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id] };
}

/** Standard notes of the instrument (New tuning starts from them and limits to −7…+5 semitones). */
export function standardNotes(inst, n) {
  return BUILT_IN[configKey(inst, n)][0].notes;
}

export const NEW_DOWN = 7;
export const NEW_UP = 5;

/** MIDI numbers → stored note names (sharps, as in the New tuning screen). */
export const midiNotes = (midis) => midis.map((m) => midiToName(m).full);
