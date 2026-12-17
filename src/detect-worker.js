// Runs the pitch detector off the main thread, so drawing never waits for it.
// Receives microphone blocks, answers with a reading every ~33 ms of audio.
import { createInputStream } from './pitch.js?v=12';
import { createHarmonicDetector } from './harmonic.js?v=12';

const DETECT_EVERY_S = 0.033;
let input = null, detector = null, every = 0, since = 0;

self.onmessage = (e) => {
  const m = e.data;
  if (m.type === 'init') {
    detector = createHarmonicDetector({ sampleRate: m.sampleRate, windowSize: m.windowSize });
    input = createInputStream({ sampleRate: m.sampleRate, windowSize: detector.inputSize });
    every = Math.round(DETECT_EVERY_S * m.sampleRate);
    since = 0;
  } else if (m.type === 'block' && input) {
    input.push(m.data);
    since += m.data.length;
    if (input.ready && since >= every) {
      since = 0;
      const r = detector.detect(input.window());
      self.postMessage(r);
    }
  }
};
