import { primeAudio, openMic, startLoop, micPermission, audioRunning } from './audio.js';
import { nearestNote, A4_DEFAULT } from './music.js';

const $ = (id) => document.getElementById(id);
const GRANTED_KEY = 'tuner.micGranted';

// Reading gates (from the Etapa 1 measurements: no wrong notes at confidence ≥ 0.95)
const CONFIDENT = 0.95;
const MIN_DB = -50; // below this: no signal
const GOOD_DB = -40; // at or above this (and very confident): good signal
const GOOD_CONF = 0.97;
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

function fmtCents(c) {
  const r = Math.round(c);
  if (r === 0) return '0';
  return (r > 0 ? '+' : '−') + Math.abs(r);
}

function onReading({ freq, confidence, db }) {
  const now = performance.now();
  const ok = freq > 0 && confidence >= CONFIDENT && db > MIN_DB;
  if (ok) {
    lastGood = now;
    const n = nearestNote(freq, a4);
    $('note').textContent = n.name;
    $('octave').textContent = n.octave;
    $('note').hidden = $('octave').hidden = false;
    $('idle').hidden = true;
    $('freq').textContent = `${freq.toFixed(1)} Hz`;
    const quality = db >= GOOD_DB && confidence >= GOOD_CONF ? 'Good signal' : 'Fair signal';
    $('status').textContent = `${quality} · A4 ${a4} Hz`;
    $('cents').textContent = fmtCents(n.cents);
  } else if (now - lastGood > HOLD_MS) {
    $('note').hidden = $('octave').hidden = true;
    $('idle').hidden = false;
    $('freq').innerHTML = '&nbsp;';
    $('status').textContent = 'No signal';
    $('cents').innerHTML = '&nbsp;';
  }
}

boot();
