// Microphone capture and the detection loop.
import { createInputStream } from './pitch.js?v=20';
import { createHarmonicDetector } from './harmonic.js?v=20';

const WORKLET_URL = new URL('./capture-worklet.js', import.meta.url).pathname + '?v=20';
const WORKER_URL = new URL('./detect-worker.js', import.meta.url).pathname + '?v=20';

export const WINDOW = 8192; // ~170 ms at 48 kHz
const DETECT_EVERY_MS = 33; // ~30 readings per second is plenty for the display
const WARMUP_MS = 600; // the noise floor is learned first; readings before this are not shown

let ctx = null;
let stream = null;
let source = null;
let capture = null; // AudioWorkletNode, or ScriptProcessorNode as a fallback
let sink = null;
let detector = null;
let input = null; // band-passed ring buffer
let rafId = 0;
let startedAt = 0;
let last = null;

function newContext() {
  ctx = new (window.AudioContext || window.webkitAudioContext)();
  // iPhone can move the context to "suspended"/"interrupted" (e.g. when the mic
  // starts or a call comes in). Try to bring it back whenever that happens.
  ctx.onstatechange = () => {
    if (ctx.state !== 'running' && document.visibilityState === 'visible') ctx.resume().catch(() => {});
  };
  return ctx;
}

/**
 * Create (or resume) the AudioContext. On iPhone this must run inside a tap
 * handler, before any `await`, so Safari lets the audio start.
 */
export function primeAudio() {
  if (!ctx || ctx.state === 'closed') newContext();
  if (ctx.state !== 'running') ctx.resume().catch(() => {});
  return ctx;
}

function liveTrack() {
  return stream && stream.getAudioTracks().find((t) => t.readyState === 'live');
}

export function audioRunning() {
  return !!ctx && ctx.state === 'running' && !!liveTrack();
}

// Detection runs in a worker (src/detect-worker.js) so the screen never waits
// for it; if workers are not available it runs here, on the main thread.
let worker = null;
function startDetector(sampleRate) {
  if (worker === null) {
    try {
      worker = new Worker(WORKER_URL, { type: 'module' });
      worker.onmessage = (e) => onDetect(e.data);
      worker.onerror = () => { worker.terminate(); worker = false; startDetector(sampleRate); };
    } catch { worker = false; }
  }
  if (worker) {
    worker.postMessage({ type: 'init', sampleRate, windowSize: WINDOW });
  } else {
    detector = createHarmonicDetector({ sampleRate, windowSize: WINDOW });
    input = createInputStream({ sampleRate, windowSize: detector.inputSize });
  }
  ready = !!worker || !!input;
}

let ready = false;
let inlineSince = 0;
let paused = false; // not on the tuner screen: skip detection (battery)
function feed(block) {
  record(block);
  if (paused) return;
  if (worker) { worker.postMessage({ type: 'block', data: block }, [block.buffer]); return; }
  if (!input) return;
  input.push(block);
  inlineSince += block.length;
  if (input.ready && inlineSince >= ctx.sampleRate * DETECT_EVERY_MS / 1000) { inlineSince = 0; onDetect(detector.detect(input.window())); }
}

function onDetect(r) {
  r.db = 20 * Math.log10(r.rms || 1e-9);
  r.warmup = performance.now() - startedAt < WARMUP_MS;
  last = r;
}

/** Connect mic → capture node → silent gain → destination. */
async function wire() {
  try { source && source.disconnect(); } catch {}
  try { capture && capture.disconnect(); } catch {}
  source = ctx.createMediaStreamSource(stream);
  startDetector(ctx.sampleRate);
  startedAt = performance.now();
  last = null;
  if (ctx.audioWorklet) {
    await ctx.audioWorklet.addModule(WORKLET_URL);
    capture = new AudioWorkletNode(ctx, 'capture', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] });
    capture.port.onmessage = (e) => feed(e.data);
  } else {
    capture = ctx.createScriptProcessor(1024, 1, 1);
    capture.onaudioprocess = (e) => feed(new Float32Array(e.inputBuffer.getChannelData(0)));
  }
  // Safari only processes nodes that lead to the destination. A zero gain keeps
  // capture running without playing the microphone back.
  sink = ctx.createGain();
  sink.gain.value = 0;
  source.connect(capture);
  capture.connect(sink);
  sink.connect(ctx.destination);
}

async function tryResume() {
  if (ctx.state === 'running') return true;
  try {
    await Promise.race([ctx.resume(), new Promise((r) => setTimeout(r, 400))]);
  } catch {}
  return ctx.state === 'running';
}

/** Ask for the microphone and wire it to the analyser. Throws the getUserMedia error. */
export async function openMic() {
  primeAudio();
  if (!liveTrack()) {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    });
    await wire();
  }
  if (!(await tryResume())) {
    // Starting the mic can leave the first context stuck on iPhone; a context
    // created while the mic is live is allowed to run.
    try { await ctx.close(); } catch {}
    newContext();
    await wire();
    await tryResume();
  }
  return audioRunning();
}

/** Calls onReading(reading) once per animation frame with the latest reading (null while audio is stopped). */
export function startLoop(onReading) {
  cancelAnimationFrame(rafId);
  paused = false;
  const tick = () => {
    onReading(ctx && ctx.state === 'running' && ready ? last : null);
    rafId = requestAnimationFrame(tick);
  };
  rafId = requestAnimationFrame(tick);
}

/** Stop calling onReading and stop analysing (the mic stays open, so coming back is instant). */
export function stopLoop() {
  cancelAnimationFrame(rafId);
  rafId = 0;
  paused = true;
}

/**
 * Play a soft sine at `freq` for `seconds` (the speaker button, SPEC 5.4).
 * Returns the time (performance.now()) when the sound ends.
 */
let refOsc = null;
export function playReference(freq, seconds = 2) {
  primeAudio();
  try { refOsc && refOsc.stop(); } catch {}
  const t0 = ctx.currentTime;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'sine';
  osc.frequency.value = freq;
  gain.gain.setValueAtTime(0, t0);
  gain.gain.linearRampToValueAtTime(0.35, t0 + 0.03);
  gain.gain.setValueAtTime(0.35, t0 + seconds - 0.4);
  gain.gain.linearRampToValueAtTime(0, t0 + seconds);
  osc.connect(gain).connect(ctx.destination);
  osc.start(t0);
  osc.stop(t0 + seconds + 0.05);
  refOsc = osc;
  return performance.now() + seconds * 1000;
}

/** Current microphone permission, when the browser can tell: 'granted' | 'denied' | 'prompt' | 'unknown'. */
export async function micPermission() {
  try {
    const s = await navigator.permissions.query({ name: 'microphone' });
    return s.state;
  } catch {
    return 'unknown';
  }
}

// ---------- raw recording (?debug only) ----------
let rec = null; // { chunks, need, got, resolve }

function record(block) {
  if (!rec) return;
  rec.chunks.push(new Float32Array(block));
  rec.got += block.length;
  if (rec.got >= rec.need) {
    const out = new Float32Array(rec.got);
    let o = 0;
    for (const c of rec.chunks) { out.set(c, o); o += c.length; }
    const done = rec.resolve;
    rec = null;
    done({ samples: out, sampleRate: ctx.sampleRate });
  }
}

/** Record `seconds` of the raw microphone signal (before any filter). */
export function recordRaw(seconds) {
  return new Promise((resolve) => {
    rec = { chunks: [], need: Math.round(seconds * ctx.sampleRate), got: 0, resolve };
  });
}

/** State for the ?debug panel. */
export function debugInfo() {
  const t = stream && stream.getAudioTracks()[0];
  let settings = {};
  try { settings = t ? t.getSettings() : {}; } catch {}
  return {
    ctx: ctx ? ctx.state : 'none',
    sampleRate: ctx ? ctx.sampleRate : 0,
    track: t ? `${t.readyState}${t.muted ? ' muted' : ''}${t.enabled ? '' : ' disabled'}` : 'none',
    settings,
  };
}

// Any tap resumes stopped audio (iPhone only allows starting audio from a tap).
for (const ev of ['touchend', 'pointerup', 'click']) {
  document.addEventListener(ev, () => {
    if (ctx && ctx.state !== 'running') ctx.resume().catch(() => {});
  }, { passive: true });
}

// iPhone suspends audio when the app goes to the background; resume on return.
// If the system ended the mic meanwhile (a call, another app), open it again.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible' || !ctx) return;
  if (ctx.state !== 'running') ctx.resume().catch(() => {});
  if (stream && !liveTrack()) {
    stream = null;
    openMic().catch((err) => console.warn('microphone (reopen):', err));
  }
});
