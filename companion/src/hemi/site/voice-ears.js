// Loads the voice model in the browser and uses it to tell voices apart.
//
// The model (CAM++ from 3D-Speaker, Apache-2.0, 29 MB) is downloaded once from Hugging Face,
// checked against the hash below and kept by the browser. It then runs on this device. No sound
// and no voice description is sent anywhere.
import { RATE, describe } from "./voice-model.js";
import { VoiceTracker } from "./voice-tracker.js";
import { people } from "./voiceprints.js";

const RUNTIME = "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/";
// The same file and name as `VOICE_MODEL` in `hemi/local_speech.py`.
export const MODEL = "3dspeaker_speech_campplus_sv_en_voxceleb_16k";
const MODEL_ADDRESS = `https://huggingface.co/csukuangfj/speaker-embedding-models/resolve/main/${MODEL}.onnx`;
const MODEL_SHA256 = "98daf9bcf1c8abf3db374fec4c27a5eda7c58705bb3f180d057b085a72a88bb5";

// Seconds of actual speech needed in a sample, with the pauses taken out.
export const MIN_SAMPLE_SECONDS = 8;
const SAME_PERSON = 0.6;

async function modelBytes() {
  const kept = await caches.open("hemi-voice-model").catch(() => null);
  const saved = await kept?.match(MODEL_ADDRESS);
  if (saved) return saved.arrayBuffer();
  const answer = await fetch(MODEL_ADDRESS);
  if (!answer.ok) throw new Error(`the voice model did not download (${answer.status})`);
  const bytes = await answer.arrayBuffer();
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  const hex = Array.from(hash, (byte) => byte.toString(16).padStart(2, "0")).join("");
  if (hex !== MODEL_SHA256) throw new Error("the voice model is not the file Hemi expects");
  await kept?.put(MODEL_ADDRESS, new Response(bytes.slice(0))).catch(() => null);
  return bytes;
}

let loading = null;

// Gives back a function that turns sound into a voice description.
export function voiceModel() {
  loading ??= (async () => {
    const ort = await import(`${RUNTIME}ort.wasm.min.mjs`);
    ort.env.wasm.wasmPaths = RUNTIME;
    ort.env.wasm.numThreads = 1;
    const session = await ort.InferenceSession.create(await modelBytes());
    const run = async (table, frames, bands) => {
      const answer = await session.run({ x: new ort.Tensor("float32", table, [1, frames, bands]) });
      return answer.embedding.data;
    };
    return (samples) => describe(samples, run);
  })();
  loading.catch(() => { loading = null; });
  return loading;
}

// A tracker for one conversation. With nobody enrolled it still tells voices apart, without names.
export async function trackerForConversation() {
  const known = (await people().catch(() => [])).filter((person) => person.model === MODEL);
  const voice = await voiceModel();
  return new VoiceTracker(voice, known.map((person) => ({ person: person.name, vector: person.vector })));
}

// Keeps the parts of a recording where someone is speaking.
function speech(samples) {
  const piece = RATE / 20;
  const levels = [];
  for (let at = 0; at + piece <= samples.length; at += piece) {
    let sum = 0;
    for (let i = at; i < at + piece; i += 1) sum += samples[i] * samples[i];
    levels.push(Math.sqrt(sum / piece));
  }
  const loud = [...levels].sort((a, b) => a - b)[Math.floor(levels.length * 0.9)] ?? 0;
  const kept = levels.map((level) => level > 0.2 * loud && level > 0.003);
  const spoken = new Float32Array(kept.filter(Boolean).length * piece);
  let filled = 0;
  kept.forEach((keep, i) => {
    if (!keep) return;
    spoken.set(samples.subarray(i * piece, (i + 1) * piece), filled);
    filled += piece;
  });
  return spoken;
}

// Makes a voice description from a person's sample. Answers { vector } or { problem }.
export async function voiceprint(samples) {
  const spoken = speech(samples);
  if (spoken.length < MIN_SAMPLE_SECONDS * RATE) return { problem: "quiet" };
  const voice = await voiceModel();
  const vector = await voice(spoken);
  return checked(vector);
}

// Answers { vector, model } for a voice Hemi may keep, or { problem } when it already knows it.
export async function checked(vector) {
  for (const person of await people()) {
    if (person.model !== MODEL) continue;
    let alike = 0;
    for (let i = 0; i < vector.length; i += 1) alike += vector[i] * person.vector[i];
    if (alike >= SAME_PERSON) return { problem: "known", name: person.name };
  }
  return { vector, model: MODEL };
}
