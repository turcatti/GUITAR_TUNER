// Chromatic mode (SPEC 5.8): any note, measured against the nearest one. No DOM.

import { freqToMidiFloat, midiToFreq, midiToName, cents as centsOf, A4_DEFAULT } from './music.js?v=19';
import { IN_TUNE, SMOOTH_MS, MIN_STEP } from './strings.js?v=19';

export const NOTE_HYST = 10; // keep the shown note until the reading is this many cents past the half-way point

export function createChromaticTuner({ a4 = A4_DEFAULT } = {}) {
  let midi = null, smooth = null, lastT = 0, freq = 0;

  function update(input, now) {
    if (!input) { smooth = null; lastT = now; return view(true); }
    freq = input.freq;
    const m = freqToMidiFloat(freq, a4);
    if (midi === null || input.fresh || Math.abs(m - midi) > 0.5 + NOTE_HYST / 100) {
      midi = Math.round(m);
      smooth = null;
    }
    const raw = centsOf(freq, midiToFreq(midi, a4));
    const w = input.weight ?? 1;
    if (smooth === null) smooth = raw;
    else if (Math.abs(raw - smooth) >= MIN_STEP) {
      smooth += (raw - smooth) * (1 - Math.exp(-Math.max(0, now - lastT) * w / SMOOTH_MS));
    }
    lastT = now;
    return view(false);
  }

  function view(silent) {
    if (silent || midi === null) return { silent: true, cents: 0, inTune: false, freq: 0, midi };
    const nm = midiToName(midi);
    return {
      silent: false, midi, name: nm.name, octave: nm.octave, freq,
      target: midiToFreq(midi, a4), cents: smooth, inTune: Math.abs(smooth) <= IN_TUNE,
    };
  }

  return { update, setA4(v) { a4 = v; midi = null; } };
}

/** Card texts for chromatic mode (SPEC 6 table, without the confirmation steps). */
export function chromaticTexts(v) {
  if (v.silent) return { verdict: 'Listening…' };
  const ac = Math.abs(v.cents);
  if (ac <= IN_TUNE) return { verdict: 'In tune' };
  const dir = v.cents < 0 ? 'Tighten' : 'Loosen';
  return { verdict: ac > 15 ? `${dir} more` : ac > 6 ? `${dir} a little` : 'Almost there' };
}
