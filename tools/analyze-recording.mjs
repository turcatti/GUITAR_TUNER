// Analyse a raw recording from the ?debug "Record 5 s" button.
// Usage: node tools/analyze-recording.mjs file.wav
import fs from 'node:fs';
import { createDetector, createInputStream } from '../src/pitch.js';
import { nearestNote } from '../src/music.js';

const b = fs.readFileSync(process.argv[2]);
const fmt = b.readUInt16LE(20), bits = b.readUInt16LE(34), sr = b.readUInt32LE(24);
let off = 12, data = null;
while (off < b.length) {
  const id = b.toString('ascii', off, off + 4), size = b.readUInt32LE(off + 4);
  if (id === 'data') { data = b.subarray(off + 8, off + 8 + size); break; }
  off += 8 + size;
}
const n = data.length / (bits / 8);
const x = new Float32Array(n);
for (let i = 0; i < n; i++) x[i] = fmt === 3 ? data.readFloatLE(i * 4) : data.readInt16LE(i * 2) / 32768;
const db = (v) => (20 * Math.log10(v || 1e-12)).toFixed(1);
console.log(`${sr} Hz, ${(n / sr).toFixed(2)} s, format ${fmt === 3 ? 'float32' : 'int16'}`);

// level per 100 ms
const hop = Math.round(sr / 10);
const lv = [];
for (let i = 0; i + hop <= n; i += hop) { let s = 0; for (let j = i; j < i + hop; j++) s += x[j] * x[j]; lv.push(Math.sqrt(s / hop)); }
console.log('RMS per 100 ms (dBFS):', lv.map(db).join(' '));

// spectrum (average of Hann-windowed 8192-sample frames): energy per band
const M = 8192;
const bands = [[0, 25], [25, 60], [60, 120], [120, 250], [250, 500], [500, 1000], [1000, 1500], [1500, 3000], [3000, 6000], [6000, 24000]];
function spectrum(from, to) {
  const acc = new Float64Array(M / 2);
  let frames = 0;
  for (let s = from; s + M <= to; s += M / 2) {
    const re = new Float64Array(M), im = new Float64Array(M);
    for (let i = 0; i < M; i++) re[i] = x[s + i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / M));
    // simple DFT via FFT
    fft(re, im);
    for (let k = 0; k < M / 2; k++) acc[k] += re[k] * re[k] + im[k] * im[k];
    frames++;
  }
  return bands.map(([lo, hi]) => {
    let e = 0;
    for (let k = Math.ceil((lo * M) / sr); k < Math.min(M / 2, (hi * M) / sr); k++) e += acc[k];
    return `${lo}-${hi}:${(10 * Math.log10(e / Math.max(frames, 1) + 1e-30)).toFixed(0)}`;
  }).join('  ');
}
function fft(re, im) {
  const N = re.length;
  for (let i = 1, j = 0; i < N; i++) { let bit = N >> 1; for (; j & bit; bit >>= 1) j ^= bit; j ^= bit; if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; } }
  for (let len = 2; len <= N; len <<= 1) {
    const a = (-2 * Math.PI) / len, wr = Math.cos(a), wi = Math.sin(a);
    for (let i = 0; i < N; i += len) { let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) { const p = i + k, q = p + len / 2; const tr = re[q] * cr - im[q] * ci, ti = re[q] * ci + im[q] * cr;
        re[q] = re[p] - tr; im[q] = im[p] - ti; re[p] += tr; im[p] += ti; const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t; } } }
}
// loudest and quietest 0.5 s
let loudIdx = 0, quietIdx = 0;
for (let i = 0; i < lv.length - 5; i++) {
  const s = lv.slice(i, i + 5).reduce((a, c) => a + c, 0);
  if (s > lv.slice(loudIdx, loudIdx + 5).reduce((a, c) => a + c, 0)) loudIdx = i;
  if (s < lv.slice(quietIdx, quietIdx + 5).reduce((a, c) => a + c, 0)) quietIdx = i;
}
console.log(`\nband energy (dB, relative) — loudest 0.5 s at ${(loudIdx / 10).toFixed(1)} s:\n  ${spectrum(loudIdx * hop, (loudIdx + 5) * hop + M)}`);
console.log(`band energy — quietest 0.5 s at ${(quietIdx / 10).toFixed(1)} s:\n  ${spectrum(quietIdx * hop, (quietIdx + 5) * hop + M)}`);

// detection over time, raw and band-passed
for (const filtered of [false, true]) {
  const det = createDetector({ sampleRate: sr });
  const st = createInputStream({ sampleRate: sr, windowSize: 4096, ...(filtered ? {} : { low: 1, high: sr / 2 - 100 }) });
  const rows = [];
  for (let i = 0; i + 512 <= n; i += 512) {
    st.push(x.subarray(i, i + 512));
    if (st.ready && (i / 512) % 9 === 0) {
      const r = det.detect(st.window());
      rows.push(`${(i / sr).toFixed(1)}s ${db(r.rms)} c=${r.confidence.toFixed(2)} ${r.freq ? r.freq.toFixed(1) + ' ' + nearestNote(r.freq).full : '-'}`);
    }
  }
  console.log(`\n${filtered ? 'BAND-PASSED' : 'RAW'} detection (every ~0.1 s):\n  ${rows.join('\n  ')}`);
}
