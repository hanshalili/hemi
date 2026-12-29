// Describes a voice as a list of numbers, the way the Python program does it.
//
// This file prepares sound for the CAM++ voice model and must stay in step with what sherpa-onnx
// does in `hemi.identity.voiceprint`, or a voice would look different in the browser.
// `evals/speakers/browser.mjs` checks that both give the same answer.
export const RATE = 16000;
const FRAME = 400; // 25 ms
const SHIFT = 160; // 10 ms
const FFT = 512;
const BANDS = 80;
const LOW_HZ = 20;
const HIGH_HZ = RATE / 2 - 400;

const mel = (hz) => 1127 * Math.log(1 + hz / 700);

const WINDOW = Float64Array.from({ length: FRAME }, (_, i) => (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (FRAME - 1))) ** 0.85);

// For each band, the first spectrum bin it uses and its weights from there on.
const FILTERS = (() => {
  const low = mel(LOW_HZ);
  const step = (mel(HIGH_HZ) - low) / (BANDS + 1);
  const filters = [];
  for (let band = 0; band < BANDS; band += 1) {
    const left = low + band * step;
    const centre = left + step;
    const right = centre + step;
    const weights = [];
    let first = -1;
    for (let bin = 0; bin < FFT / 2; bin += 1) {
      const at = mel((RATE / FFT) * bin);
      if (at <= left || at >= right) continue;
      if (first < 0) first = bin;
      weights.push(at <= centre ? (at - left) / (centre - left) : (right - at) / (right - centre));
    }
    filters.push({ first, weights: Float64Array.from(weights) });
  }
  return filters;
})();

const COS = Float64Array.from({ length: FFT / 2 }, (_, i) => Math.cos((2 * Math.PI * i) / FFT));
const SIN = Float64Array.from({ length: FFT / 2 }, (_, i) => Math.sin((2 * Math.PI * i) / FFT));
const REVERSED = Uint16Array.from({ length: FFT }, (_, i) => {
  let reversed = 0;
  for (let bit = 0; bit < 9; bit += 1) reversed |= ((i >> bit) & 1) << (8 - bit);
  return reversed;
});

function spectrum(real, imaginary) {
  for (let i = 0; i < FFT; i += 1) {
    const j = REVERSED[i];
    if (j > i) { const kept = real[i]; real[i] = real[j]; real[j] = kept; }
  }
  imaginary.fill(0);
  for (let size = 2; size <= FFT; size *= 2) {
    const half = size / 2;
    const stride = FFT / size;
    for (let start = 0; start < FFT; start += size) {
      for (let k = 0; k < half; k += 1) {
        const cos = COS[k * stride];
        const sin = SIN[k * stride];
        const a = start + k;
        const b = a + half;
        const re = real[b] * cos + imaginary[b] * sin;
        const im = imaginary[b] * cos - real[b] * sin;
        real[b] = real[a] - re; imaginary[b] = imaginary[a] - im;
        real[a] += re; imaginary[a] += im;
      }
    }
  }
}

// Sound in, a table of loudness per pitch band over time out: one row of 80 for each 10 ms.
export function features(samples) {
  const frames = Math.floor((samples.length + SHIFT / 2) / SHIFT);
  const table = new Float32Array(frames * BANDS);
  const real = new Float64Array(FFT);
  const imaginary = new Float64Array(FFT);
  const power = new Float64Array(FFT / 2);
  const length = samples.length;
  for (let frame = 0; frame < frames; frame += 1) {
    const start = frame * SHIFT + SHIFT / 2 - FRAME / 2;
    let mean = 0;
    for (let i = 0; i < FRAME; i += 1) {
      // Past either end, the sound is mirrored.
      let at = start + i;
      while (at < 0 || at >= length) at = at < 0 ? -at - 1 : 2 * length - 1 - at;
      real[i] = samples[at];
      mean += real[i];
    }
    mean /= FRAME;
    for (let i = 0; i < FRAME; i += 1) real[i] -= mean;
    for (let i = FRAME - 1; i > 0; i -= 1) real[i] -= 0.97 * real[i - 1];
    real[0] -= 0.97 * real[0];
    for (let i = 0; i < FRAME; i += 1) real[i] *= WINDOW[i];
    real.fill(0, FRAME);
    spectrum(real, imaginary);
    for (let bin = 0; bin < FFT / 2; bin += 1) power[bin] = real[bin] ** 2 + imaginary[bin] ** 2;
    for (let band = 0; band < BANDS; band += 1) {
      const { first, weights } = FILTERS[band];
      let energy = 0;
      for (let i = 0; i < weights.length; i += 1) energy += weights[i] * power[first + i];
      table[frame * BANDS + band] = Math.log(Math.max(energy, 1.1920929e-7));
    }
  }
  // Take away each band's average, so a louder or duller microphone changes less.
  for (let band = 0; band < BANDS; band += 1) {
    let mean = 0;
    for (let frame = 0; frame < frames; frame += 1) mean += table[frame * BANDS + band];
    mean /= frames;
    for (let frame = 0; frame < frames; frame += 1) table[frame * BANDS + band] -= mean;
  }
  return { table, frames };
}

export function unit(vector) {
  let length = 0;
  for (const value of vector) length += value * value;
  length = Math.sqrt(length);
  if (!length) throw new Error("a voice cannot be described by an empty vector");
  return Float32Array.from(vector, (value) => value / length);
}

// `run` takes the table and gives back the model's answer. It is passed in so that the same
// code works in the browser and in the test that runs outside one.
export async function describe(samples, run) {
  const { table, frames } = features(samples);
  return unit(await run(table, frames, BANDS));
}
