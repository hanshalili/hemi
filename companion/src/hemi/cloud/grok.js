// Grok, made by xAI, turns speech into words for the owner only.
//
// It makes about half as many mistakes as Whisper in a public comparison
// (https://artificialanalysis.ai/speech-to-text/non-streaming, read 2026-12-31) and is paid from
// the same credit at Cloudflare as Claude, so there is no xAI key to hold. Cloudflare lists it as
// keeping no data. https://developers.cloudflare.com/ai/models/xai/grok-stt/
import { GATEWAY } from "./claude.js";

export const MODEL = "xai/grok-stt";
// Millionths of a dollar for a minute of sound, looked up 2026-12-31: ten cents an hour.
export const MONEY_PER_MINUTE = 1667;

export const costOf = (seconds) => Math.ceil((seconds / 60) * MONEY_PER_MINUTE);

// `file` is a whole sound file in base64. Answers its words, "" when nobody spoke.
export async function grok(env, file, language) {
  const heard = await env.AI.run(
    MODEL,
    // `format` writes numbers and money the way people do: $25, not twenty five dollars.
    { file: `data:audio/wav;base64,${file}`, language, format: true },
    // The words are not written to the gateway's log, and no answer is kept to be reused.
    { gateway: { id: GATEWAY, collectLog: false, skipCache: true } },
  );
  const text = heard?.result?.text ?? heard?.text;
  if (typeof text !== "string") throw new Error("Grok answered without words");
  return text.trim();
}
