// How many words the browser's speech models get wrong, close to the microphone and across a room.
//
//     npm install --no-save @huggingface/transformers@4.4.0
//     node evals/listening/browser_words.mjs VOICES_FOLDER [model name ...]
//
// It reads 48 clips from the public VOiCES recordings (CC BY 4.0), six for each mix of noise and
// distance, and compares what each model wrote with what was read aloud. It runs in Node, with
// the same model files the browser downloads. Results are in docs/measurements.md.
import fs from "node:fs";
import { pipeline, env } from "@huggingface/transformers";
const ROOT = process.argv[2].replace(/\/?$/, "/");
const rows = fs.readFileSync(ROOT + "references/test_index.csv", "utf8").split("\n").slice(1).map((l) => l.split(","));
// columns: 3 distractor, 4 filename, 6 mic, 12 transcript
const have = rows.filter((r) => r.length > 12 && fs.existsSync(ROOT + r[4]));
const pick = [];
for (const noise of ["none", "babb", "musi", "tele"]) for (const mic of ["1", "5"]) {
  const some = have.filter((r) => r[3] === noise && r[6] === mic);
  for (let i = 0; i < 6; i += 1) pick.push(some[Math.floor((i * some.length) / 6)]);
}
function wav(path) {
  const b = fs.readFileSync(path);
  let at = 12;
  while (b.toString("ascii", at, at + 4) !== "data") at += 8 + b.readUInt32LE(at + 4);
  const n = b.readUInt32LE(at + 4) / 2;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i += 1) out[i] = b.readInt16LE(at + 8 + 2 * i) / 32768;
  return out;
}
const words = (t) => t.toLowerCase().replace(/[^a-z' ]/g, " ").split(/\s+/).filter(Boolean);
function errors(ref, hyp) {
  const d = Array.from({ length: ref.length + 1 }, (_, i) => [i, ...new Array(hyp.length).fill(0)]);
  for (let j = 0; j <= hyp.length; j += 1) d[0][j] = j;
  for (let i = 1; i <= ref.length; i += 1) for (let j = 1; j <= hyp.length; j += 1)
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (ref[i - 1] === hyp[j - 1] ? 0 : 1));
  return d[ref.length][hyp.length];
}
const CONFIGS = {
  "moonshine-base q8 decoder (phones now)": ["onnx-community/moonshine-base-ONNX", { encoder_model: "fp32", decoder_model_merged: "q8" }],
  "moonshine-base q4 decoder (computers now)": ["onnx-community/moonshine-base-ONNX", { encoder_model: "fp32", decoder_model_merged: "q4" }],
  "moonshine-base full decoder": ["onnx-community/moonshine-base-ONNX", { encoder_model: "fp32", decoder_model_merged: "fp32" }],
  "moonshine-tiny q8 decoder": ["onnx-community/moonshine-tiny-ONNX", { encoder_model: "fp32", decoder_model_merged: "q8" }],
  "whisper-base.en q8 decoder": ["onnx-community/whisper-base.en", { encoder_model: "fp32", decoder_model_merged: "q8" }],
  "whisper-small.en q8": ["onnx-community/whisper-small.en", { encoder_model: "q8", decoder_model_merged: "q8" }],
};
for (const name of process.argv.slice(3).length ? process.argv.slice(3) : Object.keys(CONFIGS)) {
  const [model, dtype] = CONFIGS[name];
  try {
    const run = await pipeline("automatic-speech-recognition", model, { dtype });
    const by = {};
    let seconds = 0, took = 0;
    for (const r of pick) {
      const samples = wav(ROOT + r[4]);
      const began = performance.now();
      const options = model.includes("moonshine") ? { max_new_tokens: Math.ceil((samples.length / 16000) * 6.5) + 8 } : {};
      const { text } = await run(samples, options);
      took += performance.now() - began; seconds += samples.length / 16000;
      const ref = words(r[12]);
      for (const key of ["all", r[6] === "1" ? "near" : "far", r[3]]) {
        by[key] ??= [0, 0]; by[key][0] += errors(ref, words(text)); by[key][1] += ref.length;
      }
    }
    console.log(name.padEnd(44), Object.entries(by).map(([k, [e, n]]) => `${k} ${(100 * e / n).toFixed(1)}`).join("  "), ` speed x${(seconds / (took / 1000)).toFixed(1)}`);
  } catch (error) { console.log(name, "FAILED", String(error).slice(0, 200)); }
}
