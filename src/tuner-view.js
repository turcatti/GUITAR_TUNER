// Draws the main screen (SPEC 5.1–5.7) from the view state of strings.js.

import { texts } from './strings.js?v=20';
import { splitNote, clamp } from './music.js?v=20';
import { bake, grain } from './bake.js?v=20';
import { chromaticTexts } from './chromatic.js?v=20';

const $ = (id) => document.getElementById(id);
const root = document.documentElement;
const NS = 'http://www.w3.org/2000/svg';

// ---- colour of the moment (SPEC 5.3) ----
const hx = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const mixRgb = (a, b, t) => { const A = hx(a), B = hx(b); return A.map((v, i) => Math.round(v + (B[i] - v) * t)); };
const mix3 = (a, m, b, t) => (t < 0.5 ? mixRgb(a, m, t * 2) : mixRgb(m, b, (t - 0.5) * 2));
const css = (rgb) => `rgb(${rgb.join(',')})`;

// The blurred background is drawn once in three states (far, near, in tune) and the
// states are mixed by opacity only: opacity is done by the GPU, a blur redraw is not.
const STATES = [
  { plume: '#FF5A2E', core: '#D91E1E', side: '#0E4A4E', rise: 300 },
  { plume: '#FFB238', core: '#F27A1A', side: css(mixRgb('#0E4A4E', '#0B4A3A', 0.5)), rise: 465 },
  { plume: '#3EE07A', core: '#0FA860', side: '#0B4A3A', rise: 630 },
];
function buildBackground() {
  const host = $('tbg');
  host.innerHTML = '<div class="tbg-mix"></div>';
  const mix = host.firstChild;
  const layers = STATES.map((s, i) => {
    const B = 844, y = (k) => Math.round((B - s.rise * k) * 10) / 10;
    const d = `M30,${B} C20,${y(0.25)} 150,${y(0.48)} 105,${y(0.68)} C70,${y(0.86)} 140,${y(1)} 195,${y(1)} C250,${y(1)} 310,${y(0.86)} 280,${y(0.68)} C245,${y(0.48)} 370,${y(0.25)} 360,${B} Z`;
    mix.insertAdjacentHTML('beforeend', `<svg viewBox="0 0 390 844" preserveAspectRatio="xMidYMax slice" style="opacity:${i ? 0 : 1}">
      <defs><filter id="t-soft${i}" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="38"/></filter></defs>
      <rect x="-400" y="-400" width="1190" height="1644" fill="#05080A"/>
      <g filter="url(#t-soft${i})">
        <ellipse fill="${s.side}" cx="40" cy="660" rx="150" ry="340"/>
        <ellipse fill="${s.side}" cx="360" cy="600" rx="130" ry="380"/>
        <path fill="${s.plume}" opacity="0.8" d="${d}"/>
        <ellipse fill="${s.core}" cx="175" cy="860" rx="150" ry="120" opacity="0.75"/>
      </g></svg>`);
    return mix.lastChild;
  });
  // swap each layer, and the static shade + grain, for a bitmap drawn once
  layers.forEach((l, i) => bake(l, [], 1).then((c) => { c.style.opacity = l.style.opacity; layers[i] = c; }));
  grain(document.querySelector('#tuner .bg-static .grain'));
  return { mix, layers };
}

export function proximity(c, silent) {
  return silent ? 0.35 : clamp((25 - Math.abs(c)) / 22, 0, 1);
}

// ---- cents ruler (SPEC 5.2) ----
const X0 = 4, W = 342;
const xc = (c) => X0 + (clamp(c, -50, 50) + 50) / 100 * W;
const r1 = (v) => Math.round(v * 10) / 10;

function buildRuler() {
  const g = $('ticks');
  for (let c = -50; c <= 50; c++) {
    const h = c === 0 ? 40 : c % 10 === 0 ? 24 : c % 5 === 0 ? 15 : 8;
    const op = c === 0 ? 1 : c % 10 === 0 ? 0.8 : c % 5 === 0 ? 0.5 : 0.28;
    const l = document.createElementNS(NS, 'line');
    const x = r1(xc(c));
    l.setAttribute('x1', x); l.setAttribute('x2', x);
    l.setAttribute('y1', 60); l.setAttribute('y2', 60 + h);
    l.setAttribute('stroke', '#FFFFFF');
    l.setAttribute('stroke-opacity', op);
    l.setAttribute('stroke-width', c === 0 ? 1.6 : 1);
    g.appendChild(l);
  }
  for (const c of [-40, -20, 20, 40]) {
    const t = document.createElementNS(NS, 'text');
    t.setAttribute('x', r1(xc(c))); t.setAttribute('y', 112);
    t.setAttribute('text-anchor', 'middle'); t.setAttribute('font-size', 11);
    t.setAttribute('fill', '#FFFFFF'); t.setAttribute('fill-opacity', 0.7);
    t.textContent = (c > 0 ? '+' : '−') + Math.abs(c);
    g.appendChild(t);
  }
  const zone = $('zone');
  zone.setAttribute('x', r1(xc(-3)));
  zone.setAttribute('width', r1(xc(3) - xc(-3)));
}

const LOCK = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>';

export function createTunerView({ onListen, onString }) {
  buildRuler();
  let notes = [], n = 0, buttons = [], chromatic = false, manual = false;

  const row = $('string-row');
  row.addEventListener('click', (e) => {
    const b = e.target.closest('.string');
    if (b && onString) onString(buttons.indexOf(b));
  });
  $('listen').addEventListener('click', () => onListen && onListen());

  const bg = buildBackground();
  const el = {
    screen: $('tuner'),
    readingNote: $('reading-note'), idle: $('idle'), note: $('note'), octave: $('octave'),
    freq: $('freq'), status: $('status'), meter: $('meter'), zone: $('zone'), beam: $('beam'),
    beamNum: $('beam-num'),
    chip: $('chip-string'), detect: $('chip-detect'), verdict: $('verdict'), detail: $('detail'), listen: $('listen'),
    target: $('tile-target'), oct: $('tile-octave'),
  };

  // Write to the DOM only when a value changes.
  const prev = new Map();
  const set = (key, value, apply) => { if (prev.get(key) !== value) { prev.set(key, value); apply(value); } };

  /** New tuning: the pill and the string circles (SPEC 5.4: 40 pt circles for 7 or 8 strings). */
  function setTuning(name, list) {
    notes = list; n = list.length;
    const short = list.map((x) => splitNote(x).name).join(' ');
    $('tuning-name').textContent = name;
    $('tuning-notes').textContent = short;
    $('tuning-pill').setAttribute('aria-label', `Tuning: ${name}, ${short}. Change`);
    $('tuning-pill').classList.toggle('many', n > 6);
    row.textContent = '';
    buttons = list.map((note) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'string' + (n > 6 ? ' many' : '');
      b.append(splitNote(note).name[0]);
      b.insertAdjacentHTML('beforeend', '<svg class="tick" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12l5 5 9-10"/></svg>');
      row.appendChild(b);
      return b;
    });
    for (const k of [...prev.keys()]) if (k[0] === 's' && /^s\d/.test(k)) prev.delete(k);
    prev.delete('listenLabel');
  }

  /** Strings / chromatic (SPEC 5.8) and Auto / Manual (SPEC 5.4, screen 10). */
  function setMode(m) {
    chromatic = m.chromatic; manual = m.manual;
    el.screen.classList.toggle('chromatic', chromatic);
    $('mode-label').textContent = chromatic ? 'Strings' : 'Chromatic';
    $('mode-btn').setAttribute('aria-label', chromatic ? 'Back to strings' : 'Chromatic mode');
    el.detect.innerHTML = manual ? `${LOCK}Manual` : 'Auto';
    el.detect.classList.toggle('manual', manual);
    prev.clear();
  }

  // The beam glides toward the reading on every screen frame (readings arrive ~30 per second).
  let bx = null, lastT = 0, freqT = 0;
  const GLIDE_MS = 70;

  /** What strings and chromatic mode share: colour, note, Hz, status and the ruler. */
  function paint({ silent, complete, showReading, c, inTune, name, octave, freq, a4, quality }) {
    const p = complete && !showReading ? 1 : proximity(c, silent);

    // colour of the moment: only opacities and one colour variable change, in 5 % steps
    const pq = Math.round(p * 20) / 20;
    const accent = mix3('#FF6A3D', '#FFC04D', '#4DF08A', pq);
    set('p', pq, () => {
      root.style.setProperty('--accent', css(accent)); // on the root: the tab bar uses it too
      root.style.setProperty('--accent-rgb', accent.join(','));
      bg.layers[1].style.opacity = Math.min(1, pq * 2);
      bg.layers[2].style.opacity = Math.max(0, (pq - 0.5) * 2);
    });
    set('silentBg', silent, (on) => { bg.mix.style.opacity = on ? 0.55 : 1; });

    // note, Hz, status
    set('reading', showReading, (on) => { el.readingNote.hidden = !on; el.idle.hidden = on; });
    if (showReading) {
      set('note', name, (x) => { el.note.textContent = x; });
      set('oct', octave, (x) => { el.octave.textContent = x; });
      // the Hz figure changes with every reading; 8 updates a second is plenty to read it
      const tf = performance.now();
      if (tf - freqT > 125) { freqT = tf; set('freq', freq.toFixed(1), (x) => { el.freq.textContent = `${x} Hz`; }); }
      set('status', `${quality} · A4 ${a4} Hz`, (x) => { el.status.textContent = x; });
    }

    // ruler
    const rc = Math.round(c);
    const tuned = inTune && showReading;
    set('beamOn', showReading, (on) => el.beam.classList.toggle('on', on));
    set('zone', tuned ? `rgba(${accent.join(',')},0.3)` : 'rgba(255,255,255,0.08)', (x) => el.zone.setAttribute('fill', x));
    const now = performance.now();
    const dt = Math.min(100, now - lastT); lastT = now;
    if (showReading) {
      const target = xc(c);
      bx = bx === null ? target : bx + (target - bx) * (1 - Math.exp(-dt / GLIDE_MS));
      if (Math.abs(target - bx) < 0.05) bx = target;
      set('beamX', Math.round(bx * 20) / 20, (x) => { el.beam.style.transform = `translate3d(${x}px,0,0)`; });
      set('beamTune', tuned, (on) => el.beam.classList.toggle('tuned', on));
      set('beamNum', rc, () => { el.beamNum.textContent = (rc > 0 ? '+' : rc < 0 ? '−' : '') + Math.abs(rc); });
    } else {
      bx = null;
    }
    const label = !showReading ? 'No reading' : tuned ? 'In tune' : `${Math.abs(rc)} cents ${c < 0 ? 'flat' : 'sharp'}`;
    set('meterLabel', label, (x) => el.meter.setAttribute('aria-label', x));
  }

  function card(t) {
    set('chip', t.chip, (x) => { el.chip.textContent = x; });
    set('verdict', t.verdict, (x) => { el.verdict.textContent = x; });
    set('detail', t.detail || '', (x) => { el.detail.textContent = x; el.detail.hidden = !x; });
  }

  /** String mode: v from strings.js. */
  function render(v, { a4, quality, playing }) {
    const t = texts(notes, v);
    const complete = v.complete && (v.silent || v.inTune);
    const silent = v.silent && !complete;
    const nn = splitNote(notes[v.cur]);
    paint({ silent, complete, showReading: !v.silent, c: v.cents, inTune: v.inTune, name: nn.name, octave: nn.octave, freq: v.freq, a4, quality });
    card(t);
    const showListen = !silent && !complete;
    set('listen', showListen, (on) => { el.listen.hidden = !on; });
    set('listenLabel', notes[v.cur], (x) => el.listen.setAttribute('aria-label', `Play reference ${x}`));
    set('playing', !!playing, (on) => el.listen.classList.toggle('playing', on));

    // strings (manual: the chosen string stays marked while silent, so you can see which one is locked)
    buttons.forEach((b, k) => {
      const isCur = (!silent || manual) && !complete && k === v.cur;
      const ring = isCur && v.confirming && !v.done[k];
      const done = v.done[k];
      set(`s${k}`, `${isCur}|${ring}|${done}`, () => {
        b.classList.toggle('current', isCur);
        b.classList.toggle('ring', ring);
        b.classList.toggle('done', done);
        b.setAttribute('aria-label', `String ${n - k}, ${notes[k]}${isCur && !silent ? ', playing now' : done ? ', in tune' : ''}`);
      });
      if (ring) b.style.setProperty('--p', v.progress.toFixed(3));
    });
  }

  /** Chromatic mode: v from chromatic.js. */
  function renderChromatic(v, { a4, quality }) {
    paint({ silent: v.silent, complete: false, showReading: !v.silent, c: v.cents, inTune: v.inTune, name: v.name, octave: v.octave, freq: v.freq, a4, quality });
    card({ chip: 'Chromatic mode', ...chromaticTexts(v) });
    set('listen', false, (on) => { el.listen.hidden = !on; });
    set('target', v.silent ? '–' : `${v.target.toFixed(1)} Hz`, (x) => { el.target.textContent = x; });
    set('octv', v.silent ? '–' : String(v.octave), (x) => { el.oct.textContent = x; });
  }

  return { render, renderChromatic, setTuning, setMode };
}
