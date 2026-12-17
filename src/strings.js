// String-mode logic for the main screen (SPEC 5.5, 5.6 and 6), kept free of DOM
// so it can be tested with plain numbers.

import { parseNote, midiToFreq, cents as centsOf, A4_DEFAULT } from './music.js?v=12';

export const IN_TUNE = 3; // ± cents
export const CONFIRM_MS = 800; // inside ±3 this long → string confirmed
export const ADVANCE_MS = 600; // then move to the next string (Auto)
export const SWITCH_MARGIN = 50; // another string must be this many cents closer…
export const SWITCH_MS = 150; // …for this long before Auto switches to it
export const SMOOTH_MS = 120; // display smoothing time constant
export const MIN_STEP = 0.5; // ignore changes smaller than this (cents)
export const ATTACK_MS = 200; // a string sounds a little sharp right after the pluck: no confirming yet
export const MIN_EVIDENCE = 3; // confirming needs this much reading weight (≈ 3 confident readings) inside ±3

/**
 * notes: thickest string first, e.g. ['E2','A2','D3','G3','B3','E4'].
 * update(input, now): input is null when there is no usable sound, else
 * { freq, fresh, weight } where fresh = a new note just started and weight
 * (0–1, default 1) is how far to trust this reading: weak ones move the ruler
 * slowly and count little towards a confirmation.
 */
export function createStringTuner({ notes, a4 = A4_DEFAULT }) {
  const midis = notes.map(parseNote);
  let targets = midis.map((m) => midiToFreq(m, a4));
  const n = notes.length;

  const s = {
    cur: 0,
    done: new Array(n).fill(false),
    smooth: null,
    lastT: 0,
    confirmStart: null,
    evW: 0, // weight of the readings since confirmStart…
    evSum: 0, // …and their weighted sum of cents
    confirmedAt: null,
    lock: false, // ignore the rest of the note that confirmed the previous string
    cand: -1,
    candSince: 0,
    freq: 0,
    noteAt: -Infinity, // when the current note started
  };

  function nextUndone(from) {
    for (let k = 1; k <= n; k++) {
      const i = (from + k) % n;
      if (!s.done[i]) return i;
    }
    return -1;
  }

  function select(i) {
    s.cur = i;
    s.smooth = null;
    s.confirmStart = null;
    s.confirmedAt = null;
    s.cand = -1;
  }

  function update(input, now) {
    // Auto-advance 0.6 s after a confirmation, whatever the sound is doing.
    if (s.confirmedAt !== null && now - s.confirmedAt >= ADVANCE_MS) {
      const next = nextUndone(s.cur);
      s.confirmedAt = null;
      if (next >= 0) {
        select(next);
        s.lock = input !== null; // the confirmed string may still be ringing
      }
    }

    if (input && s.lock) {
      if (input.fresh) s.lock = false;
      else input = undefined; // still the old note: show nothing, keep the lock
    }
    if (input === null) s.lock = false; // the old note is over

    if (!input) {
      s.smooth = null;
      s.confirmStart = null;
      s.cand = -1;
      s.lastT = now;
      return view(true, now);
    }

    const { freq } = input;
    if (input.fresh) s.noteAt = now;
    s.freq = freq;
    const dist = targets.map((t) => centsOf(freq, t));
    let best = 0;
    for (let i = 1; i < n; i++) if (Math.abs(dist[i]) < Math.abs(dist[best])) best = i;
    if (best !== s.cur && Math.abs(dist[s.cur]) - Math.abs(dist[best]) > SWITCH_MARGIN) {
      if (input.fresh) select(best);
      else if (s.cand !== best) { s.cand = best; s.candSince = now; }
      else if (now - s.candSince >= SWITCH_MS) select(best);
    } else {
      s.cand = -1;
    }

    const raw = dist[s.cur];
    const weight = input.weight ?? 1;
    if (s.smooth === null || input.fresh) s.smooth = raw;
    else if (Math.abs(raw - s.smooth) >= MIN_STEP) {
      const dt = Math.max(0, now - s.lastT);
      s.smooth += (raw - s.smooth) * (1 - Math.exp(-dt * weight / SMOOTH_MS));
    }
    s.lastT = now;

    if (!s.done[s.cur]) {
      if (Math.abs(s.smooth) <= IN_TUNE && now - s.noteAt >= ATTACK_MS) {
        if (s.confirmStart === null) { s.confirmStart = now; s.evW = 0; s.evSum = 0; }
        s.evW += weight;
        s.evSum += weight * raw;
        if (now - s.confirmStart >= CONFIRM_MS && s.evW >= MIN_EVIDENCE && Math.abs(s.evSum / s.evW) <= IN_TUNE) {
          s.done[s.cur] = true;
          s.confirmedAt = now;
          s.confirmStart = null;
        }
      } else {
        s.confirmStart = null;
      }
    }
    return view(false, now);
  }

  function view(silent, now) {
    const complete = s.done.every(Boolean);
    const c = silent ? 0 : s.smooth;
    const progress = !silent && s.confirmStart !== null
      ? Math.min(1, (now - s.confirmStart) / CONFIRM_MS, s.evW / MIN_EVIDENCE) : 0;
    return {
      silent,
      complete,
      cur: s.cur,
      done: s.done.slice(),
      cents: c,
      inTune: !silent && Math.abs(c) <= IN_TUNE,
      confirming: s.confirmStart !== null && !silent,
      progress,
      freq: silent ? 0 : s.freq,
      next: nextUndone(s.cur),
    };
  }

  return {
    notes,
    update,
    setA4(v) { a4 = v; targets = midis.map((m) => midiToFreq(m, a4)); },
    reset() { s.done.fill(false); select(0); s.lock = false; },
  };
}

/** "String 5 · A2" — strings count from the thinnest (1) to the thickest (n). */
export function stringLabel(notes, i, sep = ' · ') {
  return `String ${notes.length - i}${sep}${notes[i]}`;
}

/** Texts of SPEC section 6 for a view returned by update(). */
export function texts(notes, v) {
  if (v.complete && (v.silent || v.inTune)) {
    return { chip: 'All strings', verdict: 'All in tune', detail: 'Ready to play' };
  }
  if (v.silent) {
    return { chip: 'No string', verdict: 'Listening…', detail: 'Play an open string near the mic' };
  }
  const chip = stringLabel(notes, v.cur);
  if (v.inTune && v.done[v.cur]) {
    return { chip, verdict: 'In tune', detail: v.next >= 0 ? `Next: ${stringLabel(notes, v.next)}` : '' };
  }
  if (v.inTune) return { chip, verdict: 'Hold it…', detail: 'Confirming the note' };
  const ac = Math.abs(v.cents);
  const dir = v.cents < 0 ? 'Tighten' : 'Loosen';
  const verdict = ac > 15 ? `${dir} more` : ac > 6 ? `${dir} a little` : 'Almost there';
  return { chip, verdict, detail: '' };
}
