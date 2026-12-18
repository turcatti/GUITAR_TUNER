// Harmonic pitch detector, for phone microphones in real rooms.
//
// Why: through an iPhone mic, an unplugged electric guitar arrives only a few
// dB above steady room rumble (fans, AC: 40–60 Hz). A time-domain detector
// (YIN) sees the sum of both and loses confidence. In the spectrum, however,
// the string's harmonics stand well above the noise at their own frequencies.
//
// How:
//  1. Spectrum of the latest window (Hann, FFT).
//  2. Noise floor per bin: the steady part (tracked over time while nothing is
//     being detected) and the broadband part (local median). Each bin becomes
//     a "how far above the noise" value, so steady rumble counts as nothing.
//  3. Score every candidate fundamental by its harmonics minus the points
//     halfway between them (this rejects octave errors both ways).
//  4. Refine the best candidate in the time domain on a band-pass around it,
//     with the normalized correlation (also the confidence) at its period.

import { fft } from './pitch.js';

const HARMONICS = 10;
const MAX_HARMONIC_HZ = 4000;
const GRID_CENTS = 6.25; // candidate spacing (1/16 semitone)
const SNR_CLIP_DB = 30;
const FLOOR_UP_PER_FRAME = 1.004; // how fast the steady floor may rise (~+0.017 dB/frame)
const LOCAL_MEDIAN_HZ = 60; // half-width of the broadband floor estimate
// Below this, room rumble (fans, AC, mains: 40–70 Hz) often stands 10+ dB above
// the broadband floor and moves too much to be learned as steady noise. Spectral
// evidence there is ignored both ways; low notes are found by their upper harmonics.
const RUMBLE_HZ = 70;
const FULL_MARGIN = 1; // use the whole spectrum only if it scores this much better (pure low tones: +2…3; rumble artefacts: ≤ +0.4)
const SUB_HARMONICS = 4; // judge fc/k by its first few harmonics that fc does not explain: on low notes the
// harmonics sit close together and the higher ones sink into the local noise estimate
const SUB_EVIDENCE_DB = 4; // mean dB above noise of the in-between harmonics to accept fc/k
const REFINE_TOP = 6;

export function createHarmonicDetector({ sampleRate, windowSize = 8192, minFreq = 25, maxFreq = 1200 } = {}) {
  const N = windowSize;
  // Extra history before the window: the refinement filters settle in it, so the
  // analysed window is free of filter start-up transients.
  const PRE = 4096;
  const inputSize = N + PRE;
  const K = N / 2 + 1;
  const binHz = sampleRate / N;
  const hann = new Float64Array(N);
  for (let i = 0; i < N; i++) hann[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N);
  const re = new Float64Array(N);
  const im = new Float64Array(N);
  const power = new Float64Array(K);
  const smooth = new Float64Array(K);
  const steady = new Float64Array(K); // 0 = unknown yet
  const local = new Float64Array(K);
  const snr = new Float64Array(K);
  const x = new Float64Array(inputSize);
  let frames = 0;

  // candidate grid
  const cands = [];
  for (let f = minFreq; f <= maxFreq; f *= 2 ** (GRID_CENTS / 1200)) cands.push(f);
  const scores = new Float64Array(cands.length);

  const at = (arr, hz) => {
    const p = hz / binHz;
    const i = Math.floor(p);
    if (i < 0 || i + 1 >= K) return 0;
    const t = p - i;
    return arr[i] * (1 - t) + arr[i + 1] * t;
  };

  // Broadband floor: median of the smoothed power within ±LOCAL_MEDIAN_HZ,
  // computed every MEDIAN_STEP bins (sampling every other bin) and
  // interpolated in between. The floor varies slowly; this is ~8× cheaper.
  const MEDIAN_STEP = 4;
  const half = Math.max(2, Math.round(LOCAL_MEDIAN_HZ / binHz));
  const medBuf = new Float64Array(half + 2);
  function localMedian() {
    let prevK = -1, prevV = 0;
    for (let k = 0; k < K; k += MEDIAN_STEP) {
      let n = 0;
      for (let j = Math.max(1, k - half); j <= Math.min(K - 1, k + half); j += 2) medBuf[n++] = smooth[j];
      const v = n ? medBuf.subarray(0, n).sort()[n >> 1] || 1e-30 : 1e-30;
      local[k] = v;
      if (prevK >= 0) for (let q = prevK + 1; q < k; q++) local[q] = prevV + (v - prevV) * (q - prevK) / (k - prevK);
      prevK = k; prevV = v;
    }
    for (let q = prevK + 1; q < K; q++) local[q] = prevV;
  }

  /**
   * detect(samples, { track = true }) → { freq, confidence, score, rms }
   * samples: at least windowSize samples (the latest are used), high-passed.
   * track: update the steady noise floor (pass false for one-off analysis).
   */
  function detect(samples, { track = true } = {}) {
    const off = samples.length - inputSize;
    if (off < 0) throw new Error(`need ${inputSize} samples`);
    let mean = 0;
    for (let i = 0; i < inputSize; i++) mean += samples[off + i];
    mean /= inputSize;
    for (let i = 0; i < inputSize; i++) x[i] = samples[off + i] - mean;
    let sq = 0;
    for (let i = 0; i < N; i++) {
      const v = x[PRE + i];
      sq += v * v;
      re[i] = v * hann[i];
      im[i] = 0;
    }
    const rms = Math.sqrt(sq / N);
    if (rms < 1e-7) return { freq: 0, confidence: 0, score: 0, rms };

    fft(re, im, false);
    for (let k = 0; k < K; k++) {
      power[k] = re[k] * re[k] + im[k] * im[k];
      smooth[k] = frames ? 0.6 * smooth[k] + 0.4 * power[k] : power[k];
    }
    frames++;
    localMedian();
    for (let k = 0; k < K; k++) {
      const floor = Math.max(local[k], steady[k]) * 2; // ×2 ≈ +3 dB margin
      const s = 10 * Math.log10(power[k] / floor);
      snr[k] = s > 0 ? (s > SNR_CLIP_DB ? SNR_CLIP_DB : s) : 0;
    }

    // harmonic score per candidate; if nothing stands out above the rumble
    // zone (a pure low tone), score again with the whole spectrum
    let { best, bestScore } = scoreAll(RUMBLE_HZ);
    const all = scoreAll(0);
    if (all.bestScore > bestScore + FULL_MARGIN) ({ best, bestScore } = all);
    else floorHz = RUMBLE_HZ;

    let result = { freq: 0, confidence: 0, score: bestScore, rms };
    if (best >= 0 && bestScore > 0) {
      const refined = refine(subharmonic(cands[best]));
      if (refined) result = { freq: refined.freq, confidence: refined.nsdf, score: bestScore, rms };
    }

    // steady floor: learn only while nothing clear is sounding
    if (track && result.confidence < 0.5) {
      for (let k = 0; k < K; k++) {
        if (!steady[k] || smooth[k] < steady[k]) steady[k] = steady[k] ? 0.7 * steady[k] + 0.3 * smooth[k] : smooth[k];
        else steady[k] *= FLOOR_UP_PER_FRAME;
      }
    }
    return result;
  }

  // The best candidate can be a multiple of the real fundamental when some
  // harmonics are missing (e.g. the 5th and 10th, when the string is plucked a
  // fifth of the way along it: the 3rd, 6th, 9th… then look like a note of
  // their own). If the harmonics of fc/k that fc does not explain are clearly
  // there too, fc/k is the note.
  function subharmonic(fc) {
    let bestF = fc, bestEv = SUB_EVIDENCE_DB;
    for (let k = 2; k <= 5; k++) {
      const g = fc / k;
      if (g < minFreq) break;
      let ev = 0, wsum = 0, n = 0;
      for (let h = 1; h * g <= MAX_HARMONIC_HZ && h <= HARMONICS * k && n < SUB_HARMONICS; h++) {
        if (h % k === 0 || h * g < floorHz) continue;
        const w = 1 / Math.sqrt(h);
        ev += w * (peakNear(h * g) - between(h * g - g / 2));
        wsum += w;
        n++;
      }
      if (n >= 2 && wsum && ev / wsum > bestEv) { bestEv = ev / wsum; bestF = g; }
    }
    return bestF;
  }

  let floorHz = RUMBLE_HZ; // spectral evidence below this is ignored
  // SNR halfway between two harmonics; ignored in the rumble zone
  const between = (hz) => (hz < floorHz ? 0 : at(snr, hz));

  function scoreAll(minHz) {
    floorHz = minHz;
    let best = -1, bestScore = 0;
    for (let c = 0; c < cands.length; c++) {
      const f = cands[c];
      let sc = 0, wsum = 0;
      for (let h = 1; h <= HARMONICS; h++) {
        const fh = h * f;
        if (fh > MAX_HARMONIC_HZ || fh > sampleRate / 2 - binHz) break;
        if (fh < floorHz) continue;
        const w = 1 / Math.sqrt(h);
        sc += w * (peakNear(fh) - between(fh - f / 2));
        wsum += w;
      }
      scores[c] = wsum ? sc / wsum : 0;
      if (scores[c] > bestScore) { bestScore = scores[c]; best = c; }
    }
    return { best, bestScore };
  }

  // the harmonic may sit slightly off h·f (grid spacing, inharmonicity): take the max within ±½ grid step
  function peakNear(hz) {
    const d = hz * (2 ** (GRID_CENTS / 2400) - 1);
    return Math.max(at(snr, hz - d), at(snr, hz), at(snr, hz + d));
  }

  // ---------- time-domain refinement on a band around the candidate ----------
  const y = new Float64Array(inputSize);
  function refine(fc) {
    bandpass(x, y, 0.75 * fc, Math.min(REFINE_TOP * fc, 0.4 * sampleRate), sampleRate);
    const skip = PRE; // filters have settled by the start of the window
    const T0 = sampleRate / fc;
    const reach = Math.ceil(T0 * 0.15); // the candidate can be off by a few % (few harmonics → broad peak)
    const tMax = Math.ceil(T0) + reach + 2;
    const W = inputSize - skip - tMax;
    if (W < 2 * T0) return null;
    const cache = new Map();
    const nsdf = (lag) => {
      if (cache.has(lag)) return cache.get(lag);
      let r = 0, e = 0;
      for (let j = skip; j < skip + W; j++) {
        const a = y[j], b = y[j + lag];
        r += a * b;
        e += a * a + b * b;
      }
      const v = e > 0 ? (2 * r) / e : 0;
      cache.set(lag, v);
      return v;
    };
    // climb to the nearest correlation peak: coarse steps, then single samples
    const lo = Math.max(2, Math.floor(T0) - reach), hi = Math.ceil(T0) + reach;
    let t = Math.round(T0);
    for (let step = Math.max(1, Math.floor(T0 / 120)); step >= 1; step = step === 1 ? 0 : Math.max(1, step >> 1)) {
      for (;;) {
        const here = nsdf(t);
        if (t + step <= hi && nsdf(t + step) > here) t += step;
        else if (t - step >= lo && nsdf(t - step) > here) t -= step;
        else break;
      }
    }
    const bestV = nsdf(t);
    const v0 = nsdf(t - 1), v2 = nsdf(t + 1);
    const den = v0 - 2 * bestV + v2;
    const shift = den < 0 ? (0.5 * (v0 - v2)) / den : 0;
    const period = t + (Math.abs(shift) < 1 ? shift : 0);
    return { freq: sampleRate / period, nsdf: Math.max(0, bestV) };
  }

  function reset() {
    steady.fill(0);
    frames = 0;
  }

  return { detect, reset, windowSize: N, inputSize, sampleRate };
}

/** 4th-order Butterworth high-pass + 4th-order Butterworth low-pass, out-of-place. */
function bandpass(input, out, lo, hi, sr) {
  out.set(input);
  const run = (type, fc, q) => {
    const w = (2 * Math.PI * fc) / sr;
    const alpha = Math.sin(w) / (2 * q);
    const cw = Math.cos(w);
    const a0 = 1 + alpha;
    const lp = type === 'lp';
    const b0 = (lp ? (1 - cw) / 2 : (1 + cw) / 2) / a0;
    const b1 = (lp ? 1 - cw : -(1 + cw)) / a0;
    const a1 = (-2 * cw) / a0, a2 = (1 - alpha) / a0;
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    for (let i = 0; i < out.length; i++) {
      const xi = out[i];
      const yi = b0 * xi + b1 * x1 + b0 * x2 - a1 * y1 - a2 * y2;
      x2 = x1; x1 = xi; y2 = y1; y1 = yi;
      out[i] = yi;
    }
  };
  run('hp', lo, 0.5411961);
  run('hp', lo, 1.306563);
  run('lp', hi, 0.5411961);
  run('lp', hi, 1.306563);
}
