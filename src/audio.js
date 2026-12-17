// Microphone capture and the detection loop.
import { createDetector } from './pitch.js';

export const WINDOW = 4096;

let ctx = null;
let stream = null;
let analyser = null;
let detector = null;
let buf = null;
let rafId = 0;

/**
 * Create (or resume) the AudioContext. On iPhone this must run inside a tap
 * handler, before any `await`, so Safari lets the audio start.
 */
export function primeAudio() {
  if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)();
  if (ctx.state !== 'running') ctx.resume().catch(() => {});
  return ctx;
}

export function audioRunning() {
  return !!ctx && ctx.state === 'running' && !!stream && stream.getAudioTracks().some((t) => t.readyState === 'live');
}

/** Ask for the microphone and wire it to the analyser. Throws the getUserMedia error. */
export async function openMic() {
  primeAudio();
  if (!stream || !stream.getAudioTracks().some((t) => t.readyState === 'live')) {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    });
    const src = ctx.createMediaStreamSource(stream);
    analyser = ctx.createAnalyser();
    analyser.fftSize = WINDOW;
    analyser.smoothingTimeConstant = 0;
    src.connect(analyser);
    detector = createDetector({ sampleRate: ctx.sampleRate, windowSize: WINDOW });
    buf = new Float32Array(WINDOW);
  }
  if (ctx.state !== 'running') {
    try { await ctx.resume(); } catch { /* needs a tap */ }
  }
  return audioRunning();
}

/** Calls onReading({ freq, confidence, rms, db }) once per animation frame. */
export function startLoop(onReading) {
  cancelAnimationFrame(rafId);
  const tick = () => {
    if (analyser && ctx.state === 'running') {
      analyser.getFloatTimeDomainData(buf);
      const r = detector.detect(buf);
      r.db = 20 * Math.log10(r.rms || 1e-9);
      onReading(r);
    }
    rafId = requestAnimationFrame(tick);
  };
  rafId = requestAnimationFrame(tick);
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

// iPhone suspends audio when the app goes to the background; resume on return.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && ctx && ctx.state !== 'running') {
    ctx.resume().catch(() => {});
  }
});
