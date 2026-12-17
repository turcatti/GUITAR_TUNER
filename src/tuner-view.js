// Draws the main screen (SPEC 5.1–5.7) from the view state of strings.js.

import { texts } from './strings.js?v=12';
import { splitNote, clamp } from './music.js?v=12';

const $ = (id) => document.getElementById(id);
const NS = 'http://www.w3.org/2000/svg';

// ---- colour of the moment (SPEC 5.3) ----
const hx = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const mixRgb = (a, b, t) => { const A = hx(a), B = hx(b); return A.map((v, i) => Math.round(v + (B[i] - v) * t)); };
const mix3 = (a, m, b, t) => (t < 0.5 ? mixRgb(a, m, t * 2) : mixRgb(m, b, (t - 0.5) * 2));
const css = (rgb) => `rgb(${rgb.join(',')})`;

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

export function createTunerView({ notes, onListen }) {
  const n = notes.length;
  buildRuler();

  $('tuning-notes').textContent = notes.map((x) => splitNote(x).name).join(' ');

  const row = $('string-row');
  row.textContent = '';
  const buttons = notes.map((note) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'string' + (n > 6 ? ' many' : '');
    b.append(splitNote(note).name[0]);
    b.insertAdjacentHTML('beforeend', '<svg class="tick" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12l5 5 9-10"/></svg>');
    row.appendChild(b);
    return b;
  });

  $('listen').addEventListener('click', () => onListen && onListen());

  const el = {
    screen: $('tuner'), glow: $('tbg-glow'), plume: $('tbg-plume'), core: $('tbg-core'),
    sides: [...document.querySelectorAll('.tbg-side')],
    readingNote: $('reading-note'), idle: $('idle'), note: $('note'), octave: $('octave'),
    freq: $('freq'), status: $('status'), meter: $('meter'), zone: $('zone'), beam: $('beam'),
    beamGlow: $('beam-glow'), beamLine: $('beam-line'), beamNum: $('beam-num'), beamCheck: $('beam-check'),
    chip: $('chip-string'), verdict: $('verdict'), detail: $('detail'), listen: $('listen'),
  };

  // Write to the DOM only when a value changes.
  const prev = new Map();
  const set = (key, value, apply) => { if (prev.get(key) !== value) { prev.set(key, value); apply(value); } };

  function render(v, { a4, quality, playing }) {
    const t = texts(notes, v);
    const complete = v.complete && (v.silent || v.inTune);
    const silent = v.silent && !complete;
    const showReading = !v.silent;
    const c = v.cents;
    const p = complete && v.silent ? 1 : proximity(c, silent);

    // colour of the moment
    // redraw the blurred background only in 5 % steps of proximity (it is the costliest thing on screen)
    const pq = Math.round(p * 20) / 20;
    const accent = mix3('#FF6A3D', '#FFC04D', '#4DF08A', pq);
    set('p', pq + '|' + silent, () => {
      el.screen.style.setProperty('--accent', css(accent));
      el.screen.style.setProperty('--accent-rgb', accent.join(','));
      el.plume.setAttribute('fill', css(mix3('#FF5A2E', '#FFB238', '#3EE07A', pq)));
      el.core.setAttribute('fill', css(mix3('#D91E1E', '#F27A1A', '#0FA860', pq)));
      const side = css(mixRgb('#0E4A4E', '#0B4A3A', pq));
      for (const s of el.sides) s.setAttribute('fill', side);
      const rise = 300 + pq * 330, B = 844, y = (k) => r1(B - rise * k);
      el.plume.setAttribute('d', `M30,${B} C20,${y(0.25)} 150,${y(0.48)} 105,${y(0.68)} C70,${y(0.86)} 140,${y(1)} 195,${y(1)} C250,${y(1)} 310,${y(0.86)} 280,${y(0.68)} C245,${y(0.48)} 370,${y(0.25)} 360,${B} Z`);
      el.glow.setAttribute('opacity', silent ? 0.55 : 1);
      el.beamGlow.setAttribute('stroke', css(accent));
    });

    // note, Hz, status
    set('reading', showReading, (on) => { el.readingNote.hidden = !on; el.idle.hidden = on; });
    if (showReading) {
      const nn = splitNote(notes[v.cur]);
      set('note', nn.name, (x) => { el.note.textContent = x; });
      set('oct', nn.octave, (x) => { el.octave.textContent = x; });
      set('freq', v.freq.toFixed(1), (x) => { el.freq.textContent = `${x} Hz`; });
      set('status', `${quality} · A4 ${a4} Hz`, (x) => { el.status.textContent = x; });
    }

    // ruler
    const rc = Math.round(c);
    const inTune = v.inTune && showReading;
    set('beamOn', showReading, (on) => el.beam.setAttribute('opacity', on ? 1 : 0));
    set('zone', inTune ? `rgba(${accent.join(',')},0.3)` : 'rgba(255,255,255,0.08)', (x) => el.zone.setAttribute('fill', x));
    if (showReading) {
      const x = r1(xc(c));
      set('beamX', x, () => {
        for (const l of [el.beamGlow, el.beamLine]) { l.setAttribute('x1', x); l.setAttribute('x2', x); }
        el.beamNum.setAttribute('x', x);
        el.beamCheck.setAttribute('transform', `translate(${x},2)`);
      });
      set('beamTune', inTune, (on) => {
        el.beamLine.setAttribute('stroke-width', on ? 4 : 2.5);
        el.beamNum.setAttribute('opacity', on ? 0 : 1);
        el.beamCheck.setAttribute('opacity', on ? 1 : 0);
      });
      set('beamNum', rc, () => { el.beamNum.textContent = (rc > 0 ? '+' : rc < 0 ? '−' : '') + Math.abs(rc); });
    }
    const label = !showReading ? 'No reading' : inTune ? 'In tune' : `${Math.abs(rc)} cents ${c < 0 ? 'flat' : 'sharp'}`;
    set('meterLabel', label, (x) => el.meter.setAttribute('aria-label', x));

    // card
    set('chip', t.chip, (x) => { el.chip.textContent = x; });
    set('verdict', t.verdict, (x) => { el.verdict.textContent = x; });
    set('detail', t.detail, (x) => { el.detail.textContent = x; el.detail.hidden = !x; });
    const showListen = !silent && !complete;
    set('listen', showListen, (on) => { el.listen.hidden = !on; });
    set('listenLabel', notes[v.cur], (x) => el.listen.setAttribute('aria-label', `Play reference ${x}`));
    set('playing', !!playing, (on) => el.listen.classList.toggle('playing', on));

    // strings
    buttons.forEach((b, k) => {
      const isCur = !silent && !complete && k === v.cur;
      const ring = isCur && v.confirming && !v.done[k];
      const done = v.done[k];
      set(`s${k}`, `${isCur}|${ring}|${done}`, () => {
        b.classList.toggle('current', isCur);
        b.classList.toggle('ring', ring);
        b.classList.toggle('done', done);
        b.setAttribute('aria-label', `String ${n - k}, ${notes[k]}${isCur ? ', playing now' : done ? ', in tune' : ''}`);
      });
      if (ring) b.style.setProperty('--p', v.progress.toFixed(3));
    });
  }

  return { render };
}
