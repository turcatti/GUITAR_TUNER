// Bump ?v= on every deploy until the service worker (Etapa 6) handles caching: index.html, src/app.js, src/audio.js.
export const VERSION = 8;
import { primeAudio, openMic, startLoop, micPermission, debugInfo, recordRaw } from './audio.js?v=8';
import { nearestNote, cents, A4_DEFAULT } from './music.js?v=8';

const $ = (id) => document.getElementById(id);
const GRANTED_KEY = 'tuner.micGranted';

// Reading gates, measured on band-passed input (tests/pitch.test.mjs):
// no wrong notes at confidence ≥ 0.92, even with the string only ~3 dB above
// broadband noise; noise alone stays below 0.55.
const CONFIDENT = 0.92; // to start showing a note
const KEEP = 0.75; // to keep showing it while the string rings down (same note, within 50 cents)
const MIN_DB = -75; // only true silence; confidence does the real gating
const GOOD_CONF = 0.97; // at or above this: "Good signal", else "Fair signal"
const HOLD_MS = 300; // keep the last reading this long before showing "Play a string"

let a4 = A4_DEFAULT;

// ---------- screens ----------
function show(id) {
  for (const s of document.querySelectorAll('.screen')) s.hidden = s.id !== id;
}

function showPermission(blocked) {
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
  show('tuner');
  startLoop(onReading);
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

// ---------- reading view ----------
let lastGood = 0;
let heldFreq = 0;

function fmtCents(c) {
  const r = Math.round(c);
  if (r === 0) return '0';
  return (r > 0 ? '+' : '−') + Math.abs(r);
}

function onReading(reading) {
  if (DEBUG) updateDebug(reading);
  const { freq = 0, confidence = 0, db = -Infinity } = reading || {};
  const now = performance.now();
  const audible = freq > 0 && db > MIN_DB;
  const enter = audible && confidence >= CONFIDENT;
  const keep = audible && heldFreq > 0 && now - lastGood <= HOLD_MS &&
    confidence >= KEEP && Math.abs(cents(freq, heldFreq)) < 50;
  if (enter || keep) {
    lastGood = now;
    heldFreq = freq;
    const n = nearestNote(freq, a4);
    $('note').textContent = n.name;
    $('octave').textContent = n.octave;
    $('note').hidden = $('octave').hidden = false;
    $('idle').hidden = true;
    $('freq').textContent = `${freq.toFixed(1)} Hz`;
    const quality = confidence >= GOOD_CONF ? 'Good signal' : 'Fair signal';
    $('status').textContent = `${quality} · A4 ${a4} Hz`;
    $('cents').textContent = fmtCents(n.cents);
  } else if (now - lastGood > HOLD_MS) {
    heldFreq = 0;
    $('note').hidden = $('octave').hidden = true;
    $('idle').hidden = false;
    $('freq').innerHTML = '&nbsp;';
    $('status').textContent = 'No signal';
    $('cents').innerHTML = '&nbsp;';
  }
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
  btn.textContent = 'Record 5 s';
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
    const { samples, sampleRate } = await recordRaw(5);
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
  if (r) history.push([now, r.db, r.confidence, r.freq]);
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
    const n = h[3] > 0 ? nearestNote(h[3], a4) : null;
    return `${h[1].toFixed(1)} dBFS  conf ${h[2].toFixed(3)}  ${h[3].toFixed(2)} Hz${n ? ' ' + n.full : ''}`;
  };
  debugEl.textContent = [
    `v${VERSION}  ctx: ${d.ctx}  sr: ${d.sampleRate}  track: ${d.track}`,
    `mic: ${['sampleRate','channelCount','echoCancellation','noiseSuppression','autoGainControl'].map((k) => `${k}=${d.settings[k]}`).join(' ')}`,
    r ? `now:     ${fmt([0, r.db, r.confidence, r.freq])}` : 'now: no audio frames',
    `loudest 5s: ${fmt(loud)}`,
    `surest 5s:  ${fmt(sure)}`,
    `gates: enter conf >= ${CONFIDENT}, keep >= ${KEEP}, level > ${MIN_DB} dBFS`,
  ].join('\n');
}

boot();
