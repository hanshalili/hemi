// Turns a few seconds of speech into words: with Whisper on Cloudflare's computers, or for the
// owner with Grok (grok.js), which is paid for and makes fewer mistakes.
//
// This is the only place where sound leaves a person's device. The app says so beside its
// microphone, and never sends any with "Keep sound on this device" on. The sound is held in
// memory for the one call and then gone: nothing here writes it, or the words, to a log, a file
// or a database. Cloudflare lists both models as keeping no data.
import { WORDS_MONEY_CAP, allowanceGone } from "./budget.js";
import { owner } from "./claude.js";
import { costOf, grok } from "./grok.js";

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

// What went wrong may name the model or the account, never the sound or the words.
const report = (who, error) => console.error(`words failed with ${who}:`, String(error?.message ?? error).slice(0, 200));

// The words from Grok, or null when Whisper has to write them.
async function fromGrok(file, seconds, language, env, budget) {
  if (!(await budget.spendMoney(costOf(seconds), WORDS_MONEY_CAP))) return null;
  try {
    return await grok(env, file, language);
  } catch (error) {
    // Not given back: a call that broke off can still have been paid for.
    report("Grok", error);
    return null;
  }
}

// The body is the sound itself: one channel, 16,000 samples a second, 16 bit, little-endian.
// Answers { text, by }, with `by` "grok" or "whisper", or { problem } with 429 when the day's free allowance is used up.
export async function words(request, env, budget) {
  if (request.method !== "POST") return answer({ problem: "post-only" }, 405);
  const language = new URL(request.url).searchParams.get("language") ?? "en";
  if (!/^[a-z]{2}$/.test(language)) return answer({ problem: "language" }, 400);
  const most = MAX_SECONDS * RATE * 2;
  if (Number(request.headers.get("content-length") ?? 0) > most) return answer({ problem: "too-long" }, 413);
  const sound = new Uint8Array(await request.arrayBuffer());
  if (sound.length > most) return answer({ problem: "too-long" }, 413);
  if (sound.length < RATE / 2 || sound.length % 2) return answer({ problem: "not-sound" }, 400);

  const seconds = sound.length / 2 / RATE;
  const file = base64(wav(sound));
  if (request.headers.has("x-hemi-owner") && (await owner(request, env, budget)) === "yes") {
    const text = await fromGrok(file, seconds, language, env, budget);
    if (text !== null) return answer({ text, by: "grok" });
  }
  const neurons = (seconds / 60) * NEURONS_PER_MINUTE;
  if (!(await budget.spend("words", neurons))) {
    return answer({ problem: "used-up", text: "The free cloud allowance is used up for today." }, 429);
  }
  try {
    const heard = await env.AI.run(MODEL, { audio: file, language });
    return answer({ text: String(heard.text ?? "").trim(), by: "whisper" });
  } catch (error) {
    report("Whisper", error);
    await budget.correct("words", neurons, 0);
    if (allowanceGone(error)) return answer({ problem: "used-up", text: "The free cloud allowance is used up for today." }, 429);
    return answer({ problem: "failed" }, 502);
  }
}
