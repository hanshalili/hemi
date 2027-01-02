// Turns a few seconds of speech into words with Whisper, on Cloudflare's computers.
//
// This is the only place where sound leaves a person's device. The app says so beside its
// microphone, and never sends any with "Keep sound on this device" on. The sound is held in
// memory for the one call and then gone: nothing here writes it, or the words, to a log, a file
// or a database. Cloudflare lists this model as keeping no data.
import { paid } from "./pay.js";

const MODEL = "@cf/openai/whisper-large-v3-turbo";
// Cloudflare's price for the model. https://developers.cloudflare.com/workers-ai/platform/pricing/
export const NEURONS_PER_MINUTE = 46.63;
export const RATE = 16000;
// The browser cuts a recording into pieces of at most 24 seconds. Anything much longer is not Hemi.
export const MAX_SECONDS = 25;

const answer = (body, status = 200) => Response.json(body, { status, headers: { "cache-control": "no-store" } });

// Whisper wants a sound file. This puts the file's 44 byte label in front of the raw sound.
export function wav(sound) {
  const file = new Uint8Array(44 + sound.length);
  const view = new DataView(file.buffer);
  const text = (at, word) => { for (let i = 0; i < word.length; i += 1) file[at + i] = word.charCodeAt(i); };
  text(0, "RIFF"); view.setUint32(4, 36 + sound.length, true); text(8, "WAVEfmt ");
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, RATE, true); view.setUint32(28, RATE * 2, true); view.setUint16(32, 2, true);
  view.setUint16(34, 16, true); text(36, "data"); view.setUint32(40, sound.length, true);
  file.set(sound, 44);
  return file;
}

function base64(bytes) {
  let text = "";
  for (let at = 0; at < bytes.length; at += 0x8000) text += String.fromCharCode.apply(null, bytes.subarray(at, at + 0x8000));
  return btoa(text);
}

// The body is the sound itself: one channel, 16,000 samples a second, 16 bit, little-endian.
// "?live=1" marks rough words, written while people talk. They have a smaller share of the day.
// Answers { text }, or { problem } with 429 when the day's free allowance is used up.
export async function words(request, env, budget) {
  if (request.method !== "POST") return answer({ problem: "post-only" }, 405);
  const { searchParams: asked } = new URL(request.url);
  const language = asked.get("language") ?? "en";
  const kind = asked.has("live") ? "words-live" : "words";
  if (!/^[a-z]{2}$/.test(language)) return answer({ problem: "language" }, 400);
  const most = MAX_SECONDS * RATE * 2;
  if (Number(request.headers.get("content-length") ?? 0) > most) return answer({ problem: "too-long" }, 413);
  const sound = new Uint8Array(await request.arrayBuffer());
  if (sound.length > most) return answer({ problem: "too-long" }, 413);
  if (sound.length < RATE / 2 || sound.length % 2) return answer({ problem: "not-sound" }, 400);

  const neurons = (sound.length / 2 / RATE / 60) * NEURONS_PER_MINUTE;
  let audio;
  const { result: text, problem, status } = await paid(budget, kind, neurons, async (options) => {
    // Packed once, also when the call is made twice: it is most of what the server has to do here.
    audio ??= base64(wav(sound));
    const heard = await env.AI.run(MODEL, { audio, language }, options);
    return String(heard.text ?? "").trim();
  });
  if (!problem) return answer({ text });
  return answer(problem === "used-up" ? { problem, text: "The free cloud allowance is used up for today." } : { problem }, status);
}
