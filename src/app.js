// Bump ?v= on every deploy until the service worker (Etapa 6) handles caching: index.html, src/app.js, src/audio.js.
export const VERSION = 20;
import { primeAudio, openMic, startLoop, stopLoop, micPermission, debugInfo, recordRaw, playReference } from './audio.js?v=20';
import { nearestNote, parseNote, midiToFreq } from './music.js?v=20';
import { createStringTuner } from './strings.js?v=20';
import { createTunerView } from './tuner-view.js?v=20';
import { createReadingGate, CONFIDENT, MIN_SCORE, KEEP } from './gate.js?v=20';
import { createChromaticTuner } from './chromatic.js?v=20';
import { createPages } from './pages.js?v=20';
import { INSTRUMENTS, loadSettings, saveSettings, currentTuning, favorites, shortNotes } from './tunings.js?v=20';

const $ = (id) => document.getElementById(id);
const GRANTED_KEY = 'tuner.micGranted';

const settings = loadSettings();
const save = () => saveSettings(settings);
const REF_TAIL_MS = 300; // ignore the mic a little longer while the room echo dies down
let refUntil = 0; // reference tone playing until this time (performance.now())
let notes, tuner, gate, chrom, lastView = null, quality = 'Fair signal';

const view = createTunerView({
  onListen() {
    if (!lastView || settings.chromatic) return;
    refUntil = playReference(midiToFreq(parseNote(notes[lastView.cur]), settings.a4), 2);
  },
  onString(i) {
    // SPEC 5.4: tapping a string locks detection on it (manual)
    if (i < 0) return;
    tuner.lock(i);
    if (settings.detect !== 'manual') { settings.detect = 'manual'; save(); setMode(); }
    redraw();
  },
});

/** (Re)build the tuner for the current tuning, A4 and detection. keep: keep the ticks if the notes are the same. */
function rebuild(keep = false) {
  const t = currentTuning(settings);
  const old = keep && tuner && notes.join() === t.notes.join() ? tuner.state() : null;
  notes = t.notes;
  tuner = createStringTuner({ notes, a4: settings.a4, manual: settings.detect === 'manual' });
  if (old) tuner.restore(old);
  chrom = createChromaticTuner({ a4: settings.a4 });
  const top = Math.max(...notes.map((x) => midiToFreq(parseNote(x), settings.a4)));
  gate = createReadingGate({ a4: settings.a4, maxStableHz: settings.chromatic ? CHROMATIC_MAX_STABLE : 1.5 * top });
  view.setTuning(t.name, notes);
  setMode();
  lastView = null;
}
const CHROMATIC_MAX_STABLE = 1000;

function setMode() {
  view.setMode({ chromatic: settings.chromatic, manual: settings.detect === 'manual' });
}

/** Draw the silent state at once (after a change, before the next reading). */
function redraw() {
  const now = performance.now();
  if (settings.chromatic) view.renderChromatic(chrom.update(null, now), { a4: settings.a4, quality });
  else { lastView = tuner.update(null, now); view.render(lastView, { a4: settings.a4, quality, playing: false }); }
}

$('mode-btn').addEventListener('click', () => {
  settings.chromatic = !settings.chromatic;
  save();
  const top = Math.max(...notes.map((x) => midiToFreq(parseNote(x), settings.a4)));
  gate = createReadingGate({ a4: settings.a4, maxStableHz: settings.chromatic ? CHROMATIC_MAX_STABLE : 1.5 * top });
  setMode();
  redraw();
});

// ---------- favorites sheet (05) ----------
const instLabel = () => `${INSTRUMENTS[settings.inst].label} · ${settings.n} strings`;

function openSheet() {
  const list = $('sheet-list');
  list.textContent = '';
  const cur = currentTuning(settings);
  for (const t of favorites(settings)) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'fav';
    b.innerHTML = `<span class="two"><span class="fav-name"></span><span class="fav-notes"></span></span>`;
    b.querySelector('.fav-name').textContent = t.name;
    b.querySelector('.fav-notes').textContent = shortNotes(t.notes);
    if (t.id === cur.id) {
      b.insertAdjacentHTML('beforeend', '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#FFFFFF" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-label="Selected" role="img"><path d="M5 12l5 5 9-10"/></svg>');
      b.setAttribute('aria-current', 'true');
    }
    b.addEventListener('click', () => { pickTuning(t.id); closeSheet(); });
    list.appendChild(b);
  }
  $('sheet-sub').textContent = instLabel();
  $('sheet').classList.remove('closing');
  $('sheet').hidden = false;
  document.body.classList.add('sheet-open');
}
function closeSheet() {
  const el = $('sheet');
  document.body.classList.remove('sheet-open');
  if (el.hidden || el.classList.contains('closing')) return;
  if (REDUCED.matches) { el.hidden = true; return; }
  el.classList.add('closing'); // slide down, then hide
  setTimeout(() => { el.hidden = true; el.classList.remove('closing'); }, 220);
}
const REDUCED = matchMedia('(prefers-reduced-motion: reduce)');
$('tuning-pill').addEventListener('click', openSheet);
$('sheet').querySelector('.sheet-close').addEventListener('click', closeSheet);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeSheet(); });

function pickTuning(id) {
  if (settings.tuning === id) return;
  settings.tuning = id;
  save();
  rebuild();
  redraw();
}

// ---------- screens and navigation (#tuner, #tunings, #new) ----------
let micReady = false;
function route() {
  const h = location.hash.slice(1);
  const page = h === 'tunings' || h === 'new' ? h : 'tuner';
  if (page !== 'tuner') { $('sheet').hidden = true; document.body.classList.remove('sheet-open'); }
  if (page === 'tuner') {
    if (!micReady) return;
    show('tuner');
    fitStage();
    gate.reset();
    redraw();
    startLoop(onReading);
    return;
  }
  stopLoop();
  if (page === 'tunings') { renderTunings(); show('tunings'); }
  else { openEditor(); show('new'); }
  bakePages();
}
window.addEventListener('hashchange', route);

// ---------- screens ----------
// Page changes: the new page fades in and slides a little from the side it lies on
// (Tuner on the left, Tunings on the right, New tuning from below). The tab bar
// stays put; its highlight slides to the new tab.
const ORDER = { tuner: 0, tunings: 1 };
let current = null;
function show(id) {
  const from = current;
  current = id;
  for (const s of document.querySelectorAll('.screen')) {
    const on = s.id === id;
    if (s.hidden === !on) continue;
    s.hidden = !on;
    s.classList.remove('enter-left', 'enter-right', 'enter-up', 'enter-fade');
    if (!on || !from || REDUCED.matches) continue;
    const dir = id === 'new' ? 'up'
      : from === 'new' ? 'fade'
        : (ORDER[id] ?? 0) > (ORDER[from] ?? 0) ? 'right' : 'left';
    void s.offsetWidth; // restart the animation
    s.classList.add(`enter-${dir}`);
  }
  updateNav(id);
}

const nav = $('nav');
const navPill = nav.querySelector('.nav-pill');
function updateNav(id) {
  const onNav = id === 'tuner' || id === 'tunings';
  nav.hidden = false;
  nav.classList.toggle('away', !onNav);
  nav.classList.toggle('on-tuner', id === 'tuner');
  if (!onNav) return;
  for (const t of nav.querySelectorAll('.tab')) {
    const on = t.dataset.page === id;
    t.classList.toggle('active', on);
    if (on) {
      t.setAttribute('aria-current', 'page');
      navPill.style.width = `${t.offsetWidth}px`;
      navPill.style.transform = `translate3d(${t.offsetLeft - 5}px,0,0)`;
    } else t.removeAttribute('aria-current');
  }
}
// the browser may still be loading the font when the bar is first laid out
document.fonts && document.fonts.ready.then(() => current && updateNav(current));
// :active styles on iPhone need a touch listener
document.addEventListener('touchstart', () => {}, { passive: true });

function showPermission(blocked) {
  nav.hidden = true;
  const el = $('perm');
  el.classList.toggle('blocked', blocked);
  el.querySelector('.mic-slash').style.display = blocked ? '' : 'none';
  el.querySelector('.perm-icon').style.color = blocked ? '#FF9A6A' : '#FFFFFF';
  $('perm-plume').setAttribute('fill', blocked ? '#FF5A2E' : '#3D8BFF');
  $('perm-core').setAttribute('fill', blocked ? '#D91E1E' : '#2E5BD9');
  $('perm-title').textContent = blocked ? 'Microphone blocked' : 'The tuner needs to hear your instrument';
  $('perm-text').textContent = blocked
    ? 'Without the microphone, the tuner can’t hear your strings.'
    : 'Sound is analyzed on your device. Nothing is recorded or sent.';
  $('perm-steps').hidden = !blocked;
  $('perm-btn').textContent = blocked ? 'Try again' : 'Allow microphone';
  $('perm-foot').textContent = blocked ? 'After allowing access, tap Try again.' : 'Your iPhone will ask you to confirm.';
  show('perm');
}

function showTuner() {
  micReady = true;
  route();
  // draw the Tunings background ahead, while idle, so the first visit slides smoothly
  const idle = window.requestIdleCallback || ((f) => setTimeout(f, 1500));
  setTimeout(() => idle(() => bakePages(), { timeout: 3000 }), 1200);
}

// ---------- permission flow ----------
function isDenied(err) {
  return err && (err.name === 'NotAllowedError' || err.name === 'SecurityError' || err.name === 'PermissionDeniedError');
}

$('perm-btn').addEventListener('click', async () => {
  primeAudio(); // must happen synchronously inside the tap (iPhone)
  const btn = $('perm-btn');
  btn.disabled = true;
  try {
    await openMic();
    localStorage.setItem(GRANTED_KEY, '1');
    showTuner();
  } catch (err) {
    console.warn('microphone:', err);
    showPermission(true);
  } finally {
    btn.disabled = false;
  }
});

async function boot() {
  const perm = await micPermission();
  if (perm === 'denied') return showPermission(true);
  const grantedBefore = localStorage.getItem(GRANTED_KEY) === '1' || perm === 'granted';
  if (!grantedBefore) return showPermission(false);
  // Granted before: try to start without a tap. If the browser still needs a
  // tap to start audio, fall back to the "Allow microphone" screen.
  try {
    if (await openMic()) return showTuner();
  } catch (err) {
    if (isDenied(err)) return showPermission(true);
  }
  showPermission(false);
}

// ---------- main screen ----------

/** Fit the 390 × 844 design stage to the window (SPEC 4.1). */
// Fits the 390-wide design to the device (SPEC 4.1): sizes follow the screen width,
// the top bar sits under the clock, the card and the tab bar sit on the bottom edge,
// and only the middle (note and ruler) gives way when the screen is short, as in
// Safari with its toolbars. Units below are design points.
const L = {
  topGap: 9, // below the clock (design: 56 with a 47-point status bar)
  topMin: 14, // when the page starts below the clock (Safari)
  barH: 48, // top bar height
  navH: 58, navGapToHome: -10, navMin: 14, // tab bar (CSS pixels, never scaled): 24 above the edge with a 34-point home bar
  cardToNav: 242, // card top to tab bar top
  readingH: 186, meterH: 150, // note block and ruler
  gapA: 28, gapB: 52, // top bar → note, ruler → card
  gapMin: 0.35, // gaps may shrink to this share
  noteH: 136, // the big letter: the part of the note block that may shrink…
  readingMin: 0.5, // …down to this scale (the small texts under it keep their size)
};
const probe = document.createElement('div');
probe.style.cssText = 'position:fixed;visibility:hidden;padding-top:env(safe-area-inset-top);padding-bottom:env(safe-area-inset-bottom)';
document.body.appendChild(probe);

function fitStage() {
  const w = window.innerWidth, h = window.innerHeight;
  const cs = getComputedStyle(probe);
  let st = parseFloat(cs.paddingTop) || 0, sb = parseFloat(cs.paddingBottom) || 0;
  const q = new URLSearchParams(location.search), fake = q.has('debug') && q.get('safe'); // ?debug&safe=47,34 to try notch sizes
  if (fake) [st, sb] = fake.split(',').map(Number);
  // narrower than the design: everything a little smaller; wider: same sizes, more room
  let k = Math.min(w / 390, 1);
  let lay;
  for (let i = 0; i < 2; i++) {
    const H = h / k, top = st > 0 ? st / k + L.topGap : L.topMin;
    const navBottom = Math.max(L.navMin, sb + L.navGapToHome); // CSS pixels: the tab bar is the same on every page
    const cardTop = H - (navBottom + L.navH) / k - L.cardToNav;
    const room = cardTop - (top + L.barH); // for the gaps, the note block and the ruler
    const natural = L.gapA + L.gapB + L.readingH + L.meterH;
    let f = 1, rs = 1;
    if (room < natural) {
      f = Math.max(L.gapMin, (room - L.readingH - L.meterH) / (L.gapA + L.gapB));
      const left = room - L.meterH - f * (L.gapA + L.gapB);
      if (left < L.readingH) rs = Math.max(L.readingMin, 1 - (L.readingH - left) / L.noteH);
    } else {
      f = (room - L.readingH - L.meterH) / (L.gapA + L.gapB); // taller: wider gaps, same proportions
    }
    const readingH = L.readingH - (1 - rs) * L.noteH;
    const need = L.meterH + f * (L.gapA + L.gapB) + readingH;
    lay = { H, top, navBottom, cardTop, f, rs, readingH };
    if (need <= room + 0.5) break;
    k *= H / (H + need - room); // still too short: make everything a little smaller
  }
  const { H, top, navBottom, cardTop, f, rs, readingH } = lay;
  const reading = top + L.barH + f * L.gapA;
  const stage = $('stage');
  stage.style.width = `${w / k}px`;
  stage.style.height = `${H}px`;
  stage.style.transform = `scale(${k})`;
  const set = (n, v) => stage.style.setProperty(n, `${Math.round(v * 10) / 10}px`);
  set('--y-top', top);
  set('--y-reading', reading);
  set('--y-meter', reading + readingH);
  set('--y-card', cardTop);
  document.documentElement.style.setProperty('--nav-bottom', `${navBottom}px`);
  stage.style.setProperty('--reading-scale', rs.toFixed(3));
}
window.addEventListener('resize', fitStage);
fitStage();

function onReading(reading) {
  if (DEBUG) updateDebug(reading);
  const now = performance.now();
  const a4 = settings.a4;
  if (settings.chromatic) {
    const g = gate.step(reading, now);
    quality = g.quality;
    view.renderChromatic(chrom.update(g.input, now), { a4, quality });
    return;
  }
  const playing = now < refUntil;
  if (now < refUntil + REF_TAIL_MS) {
    // The mic hears the reference tone: keep the screen as it is.
    gate.reset();
    if (lastView) view.render(lastView, { a4, quality, playing });
    return;
  }
  const g = gate.step(reading, now);
  quality = g.quality;
  lastView = tuner.update(g.input, now);
  view.render(lastView, { a4, quality, playing: false });
}

// ---------- ?debug panel (diagnostics for testing on a phone) ----------
const DEBUG = new URLSearchParams(location.search).has('debug');
let debugEl = null;
let lastDebug = 0;
let history = []; // [time, db, confidence, freq] for the last 5 s

/** 32-bit float mono WAV. */
function wavBlob(samples, sampleRate) {
  const buf = new ArrayBuffer(44 + samples.length * 4);
  const v = new DataView(buf);
  const str = (o, t) => { for (let i = 0; i < t.length; i++) v.setUint8(o + i, t.charCodeAt(i)); };
  str(0, 'RIFF'); v.setUint32(4, 36 + samples.length * 4, true); str(8, 'WAVE');
  str(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 3, true); v.setUint16(22, 1, true);
  v.setUint32(24, sampleRate, true); v.setUint32(28, sampleRate * 4, true); v.setUint16(32, 4, true); v.setUint16(34, 32, true);
  str(36, 'data'); v.setUint32(40, samples.length * 4, true);
  new Float32Array(buf, 44).set(samples);
  return new Blob([buf], { type: 'audio/wav' });
}

function addRecordButton() {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.textContent = 'Record 15 s';
  btn.style.cssText = 'position:fixed;top:calc(env(safe-area-inset-top) + 12px);right:12px;z-index:100;padding:10px 14px;border-radius:10px;border:1px solid #9f9;background:rgba(0,0,0,.7);color:#9f9;font:13px ui-monospace,Menlo,monospace';
  let file = null;
  btn.addEventListener('click', async () => {
    if (file) {
      // second tap: share (Save to Files, AirDrop, Messages…) or download
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        try { await navigator.share({ files: [file] }); } catch {}
      } else {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(file); a.download = file.name; a.click();
      }
      return;
    }
    btn.disabled = true;
    btn.textContent = 'Recording…';
    const { samples, sampleRate } = await recordRaw(15);
    const stamp = new Date().toISOString().slice(11, 19).replace(/:/g, '');
    file = new File([wavBlob(samples, sampleRate)], `tuner-raw-${stamp}.wav`, { type: 'audio/wav' });
    btn.disabled = false;
    btn.textContent = 'Share recording';
  });
  document.body.appendChild(btn);
}

function updateDebug(r) {
  if (!debugEl) {
    addRecordButton();
    debugEl = document.createElement('pre');
    debugEl.style.cssText = 'position:fixed;left:8px;right:8px;bottom:calc(env(safe-area-inset-bottom) + 8px);margin:0;padding:8px;font:11px/1.35 ui-monospace,Menlo,monospace;color:#9f9;background:rgba(0,0,0,.7);border-radius:8px;white-space:pre-wrap;z-index:99;pointer-events:none';
    document.body.appendChild(debugEl);
  }
  const now = performance.now();
  if (r) history.push([now, r.db, r.confidence, r.freq, r.score]);
  while (history.length && now - history[0][0] > 5000) history.shift();
  if (now - lastDebug < 200) return;
  lastDebug = now;
  const d = debugInfo();
  let loud = null, sure = null;
  for (const h of history) {
    if (!loud || h[1] > loud[1]) loud = h;
    if (!sure || h[2] > sure[2]) sure = h;
  }
  const fmt = (h) => {
    if (!h) return '–';
    const n = h[3] > 0 ? nearestNote(h[3], settings.a4) : null;
    return `${h[1].toFixed(1)} dBFS  conf ${h[2].toFixed(2)}  score ${(h[4] || 0).toFixed(1)}  ${h[3].toFixed(1)} Hz${n ? ' ' + n.full : ''}`;
  };
  debugEl.textContent = [
    `v${VERSION}  ctx: ${d.ctx}  sr: ${d.sampleRate}  track: ${d.track}`,
    `mic: ${['sampleRate','channelCount','echoCancellation','noiseSuppression','autoGainControl'].map((k) => `${k}=${d.settings[k]}`).join(' ')}`,
    r ? `now:     ${fmt([0, r.db, r.confidence, r.freq, r.score])}` : 'now: no audio frames',
    `loudest 5s: ${fmt(loud)}`,
    `surest 5s:  ${fmt(sure)}`,
    `gates: enter conf >= ${CONFIDENT} & score >= ${MIN_SCORE}, keep >= ${KEEP}`,
  ].join('\n');
}

// ---------- Tunings (13) and New tuning (14) ----------
const { renderTunings, openEditor, bakePages } = createPages({
  settings, save,
  changed(what) {
    // what: 'tuning' (instrument, strings or tuning), 'a4', 'detect'
    if (what === 'detect') { tuner.setManual(settings.detect === 'manual'); setMode(); return; }
    rebuild(false);
  },
});

rebuild();
boot();
