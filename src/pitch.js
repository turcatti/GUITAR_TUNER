// Pitch detection: YIN (de Cheveigné & Kawahara, 2002).
// The difference function is computed through an FFT cross-correlation,
// so a 4096-sample window costs well under a millisecond.

export const MIN_FREQ = 30;
export const MAX_FREQ = 1200;
const THRESHOLD = 0.12;
const NEAR_BEST = 0.06; // when no dip passes THRESHOLD: first dip within this of the deepest
const REFINE_CUTOFF = 5; // low-pass cutoff for refinement, × fundamental
const SKIP_RADIANS = 16; // filter start-up skipped, in radians of the cutoff

// ---------- FFT (in-place, radix-2, complex) ----------
export function fft(re, im, inverse) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      let t = re[i]; re[i] = re[j]; re[j] = t;
      t = im[i]; im[i] = im[j]; im[j] = t;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = ((inverse ? 2 : -2) * Math.PI) / len;
    const wr = Math.cos(ang), wi = Math.sin(ang);
    const half = len >> 1;
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < half; k++) {
        const a = i + k, b = a + half;
        const xr = re[b] * cr - im[b] * ci;
        const xi = re[b] * ci + im[b] * cr;
        re[b] = re[a] - xr; im[b] = im[a] - xi;
        re[a] += xr; im[a] += xi;
        const ncr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = ncr;
      }
    }
  }
  if (inverse) for (let i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
}

/**
 * Create a detector for a fixed window size and sample rate.
 * detect(samples) → { freq, confidence, rms }
 *   freq: Hz, or 0 when nothing reliable was found
 *   confidence: 0..1 (1 − YIN aperiodicity at the chosen lag)
 *   rms: linear RMS of the window (dBFS = 20·log10(rms))
 */
export function createDetector({ sampleRate, windowSize = 4096, minFreq = MIN_FREQ, maxFreq = MAX_FREQ } = {}) {
  const N = windowSize;
  const tauMin = Math.max(2, Math.floor(sampleRate / maxFreq));
  const tauMax = Math.min(Math.ceil(sampleRate / minFreq), Math.floor(N / 2));
  const W = N - tauMax; // integration window
  let size = 1;
  while (size < N + W) size <<= 1;

  const x = new Float64Array(N);
  const prefix = new Float64Array(N + 1);
  const aRe = new Float64Array(size), aIm = new Float64Array(size);
  const bRe = new Float64Array(size), bIm = new Float64Array(size);
  const d = new Float64Array(tauMax + 2);
  const dn = new Float64Array(tauMax + 2);
  const y = new Float64Array(N);

  function detect(samples) {
    const off = samples.length - N; // use the most recent N samples
    if (off < 0) throw new Error(`need ${N} samples`);

    let mean = 0;
    for (let i = 0; i < N; i++) mean += samples[off + i];
    mean /= N;
    let sq = 0;
    prefix[0] = 0;
    for (let i = 0; i < N; i++) {
      const v = samples[off + i] - mean;
      x[i] = v;
      sq += v * v;
      prefix[i + 1] = sq;
    }
    const rms = Math.sqrt(sq / N);
    if (rms < 1e-7) return { freq: 0, confidence: 0, rms };

    // r(tau) = Σ_{j<W} x[j]·x[j+tau]  via FFT cross-correlation
    aRe.fill(0); aIm.fill(0); bRe.fill(0); bIm.fill(0);
    for (let i = 0; i < N; i++) aRe[i] = x[i];
    for (let i = 0; i < W; i++) bRe[i] = x[i];
    fft(aRe, aIm, false);
    fft(bRe, bIm, false);
    for (let k = 0; k < size; k++) {
      // A · conj(B)
      const r = aRe[k] * bRe[k] + aIm[k] * bIm[k];
      const i = aIm[k] * bRe[k] - aRe[k] * bIm[k];
      aRe[k] = r; aIm[k] = i;
    }
    fft(aRe, aIm, true);

    // d(tau) = e0 + e(tau) − 2 r(tau)
    const e0 = prefix[W];
    d[0] = 0;
    for (let tau = 1; tau <= tauMax + 1 && tau + W <= N; tau++) {
      const v = e0 + (prefix[tau + W] - prefix[tau]) - 2 * aRe[tau];
      d[tau] = v > 0 ? v : 0;
    }
    const last = Math.min(tauMax + 1, N - W);

    // cumulative mean normalized difference
    dn[0] = 1;
    let run = 0;
    for (let tau = 1; tau <= last; tau++) {
      run += d[tau];
      dn[tau] = run > 0 ? (d[tau] * tau) / run : 1;
    }

    // absolute threshold: first dip under THRESHOLD, then follow to its minimum
    let tau = -1;
    for (let t = tauMin; t < last; t++) {
      if (dn[t] < THRESHOLD) {
        while (t + 1 < last && dn[t + 1] < dn[t]) t++;
        tau = t;
        break;
      }
    }
    if (tau < 0) {
      // No dip under the threshold (weak or noisy signal). The deepest dip is
      // often a multiple of the period (an octave or a fifth too low), so take
      // the FIRST local minimum that is almost as deep as the deepest one.
      let best = tauMin;
      for (let t = tauMin + 1; t < last; t++) if (dn[t] < dn[best]) best = t;
      const limit = dn[best] + NEAR_BEST;
      tau = best;
      for (let t = tauMin + 1; t < best; t++) {
        if (dn[t] <= limit && dn[t] <= dn[t - 1] && dn[t] <= dn[t + 1]) { tau = t; break; }
      }
    }
    if (tau <= tauMin || tau >= last - 1) return { freq: 0, confidence: 0, rms };

    // 3-point parabolic interpolation on the raw difference function (coarse period)
    const coarse = tau + parabolicShift(d[tau - 1], d[tau], d[tau + 1]);

    // Refinement: low-pass the window around the detected note, then recompute d(τ)
    // only near the period, using the longest integration window available.
    // A linear filter keeps the period exactly but removes most broadband noise,
    // which otherwise shifts the broad, shallow dip of low notes.
    const period = refine(coarse);

    const confidence = Math.max(0, Math.min(1, 1 - dn[tau]));
    return { freq: sampleRate / period, confidence, rms };
  }

  function refine(coarse) {
    const f0 = sampleRate / coarse;
    const fc = Math.min(REFINE_CUTOFF * f0, 0.4 * sampleRate);
    lowpass(x, y, fc, sampleRate);
    // skip the filter's start-up transient
    const skip = Math.min(Math.ceil((SKIP_RADIANS * sampleRate) / (2 * Math.PI * fc)), N >> 2);
    let t = Math.round(coarse);
    // walk to the local minimum; a noisy coarse estimate can be off by several samples
    const maxSteps = 3 + Math.ceil(coarse * 0.03); // ≈ 50 cents
    const Wr = N - skip - (t + maxSteps + 2); // room for the largest lag we may visit
    if (Wr < t) return coarse; // not enough room, keep the coarse estimate
    const dr = (lag) => {
      let acc = 0;
      for (let j = skip; j < skip + Wr; j++) {
        const v = y[j] - y[j + lag];
        acc += v * v;
      }
      return acc;
    };
    let d0 = dr(t - 1), d1 = dr(t), d2 = dr(t + 1);
    for (let step = 0; step < maxSteps; step++) {
      if (d0 < d1 && d0 <= d2) { t--; d2 = d1; d1 = d0; d0 = dr(t - 1); }
      else if (d2 < d1) { t++; d0 = d1; d1 = d2; d2 = dr(t + 1); }
      else break;
    }
    if (!(d1 <= d0 && d1 <= d2)) return coarse;
    const p = t + parabolicShift(d0, d1, d2);
    // safety: refinement must agree with the coarse estimate (within ~60 cents)
    return Math.abs(1200 * Math.log2(p / coarse)) < 60 ? p : coarse;
  }

  return { detect, windowSize: N, sampleRate };
}

function parabolicShift(s0, s1, s2) {
  const den = s0 - 2 * s1 + s2;
  if (den <= 0) return 0;
  const shift = (0.5 * (s0 - s2)) / den;
  return Math.abs(shift) < 1 ? shift : 0;
}

/** 4th-order Butterworth low-pass (two cascaded biquads), out-of-place. */
function lowpass(input, out, fc, sr) {
  const qs = [0.5411961, 1.3065630]; // Butterworth Q values for 4th order
  out.set(input);
  for (const q of qs) {
    const w = (2 * Math.PI * fc) / sr;
    const alpha = Math.sin(w) / (2 * q);
    const cw = Math.cos(w);
    const a0 = 1 + alpha;
    const b0 = (1 - cw) / 2 / a0, b1 = (1 - cw) / a0, b2 = b0;
    const a1 = (-2 * cw) / a0, a2 = (1 - alpha) / a0;
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    for (let i = 0; i < out.length; i++) {
      const xi = out[i];
      const yi = b0 * xi + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
      x2 = x1; x1 = xi; y2 = y1; y1 = yi;
      out[i] = yi;
    }
  }
}

// ---------- Input stream: continuous band-pass + ring buffer ----------
// Guitar and bass live between ~30 Hz and a few kHz. Everything above the
// band (mic hiss, room noise) only lowers the detector's confidence, and
// raising the volume does not help (signal and hiss grow together). Filtering
// the whole stream, with state kept between blocks, removes that noise without
// start-up transients inside the analysis window.

export const BAND_LOW = 25; // Hz, default 4th-order high-pass (rumble, handling noise)
export const BAND_HIGH = 1500; // Hz, 4th-order Butterworth low-pass (hiss)

function biquadCoefs(type, fc, q, sr) {
  const w = (2 * Math.PI * fc) / sr;
  const alpha = Math.sin(w) / (2 * q);
  const cw = Math.cos(w);
  const a0 = 1 + alpha;
  const lp = type === 'lowpass';
  const b0 = (lp ? (1 - cw) / 2 : (1 + cw) / 2) / a0;
  const b1 = (lp ? 1 - cw : -(1 + cw)) / a0;
  return { b0, b1, b2: b0, a1: (-2 * cw) / a0, a2: (1 - alpha) / a0, x1: 0, x2: 0, y1: 0, y2: 0 };
}

export function createInputStream({ sampleRate, windowSize = 4096, low = BAND_LOW, high = BAND_HIGH } = {}) {
  // 4th-order Butterworth high-pass: room rumble (fans, AC, handling) sits
  // just below the lowest strings and must be cut steeply.
  const stages = [
    biquadCoefs('highpass', low, 0.5411961, sampleRate),
    biquadCoefs('highpass', low, 1.306563, sampleRate),
    biquadCoefs('lowpass', high, 0.5411961, sampleRate),
    biquadCoefs('lowpass', high, 1.306563, sampleRate),
  ];
  const ring = new Float32Array(windowSize);
  const out = new Float32Array(windowSize);
  let pos = 0;
  let filled = 0;

  function push(block) {
    for (let i = 0; i < block.length; i++) {
      let v = block[i];
      for (const s of stages) {
        const y = s.b0 * v + s.b1 * s.x1 + s.b2 * s.x2 - s.a1 * s.y1 - s.a2 * s.y2;
        s.x2 = s.x1; s.x1 = v; s.y2 = s.y1; s.y1 = y;
        v = y;
      }
      ring[pos] = v;
      pos = (pos + 1) % windowSize;
    }
    filled = Math.min(windowSize, filled + block.length);
  }

  /** The latest windowSize filtered samples, oldest first (reuses one buffer). */
  function window() {
    out.set(ring.subarray(pos), 0);
    out.set(ring.subarray(0, pos), windowSize - pos);
    return out;
  }

  function reset() {
    for (const s of stages) s.x1 = s.x2 = s.y1 = s.y2 = 0;
    ring.fill(0);
    pos = 0;
    filled = 0;
  }

  return { push, window, reset, get ready() { return filled >= windowSize; } };
}
