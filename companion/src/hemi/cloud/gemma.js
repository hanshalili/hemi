// The one AI model Hemi's server asks to write: Gemma 4, an open model from Google that
// Cloudflare runs and lists as keeping no data. Routes ask through this file and never call
// Cloudflare's AI themselves, so a second AI can be put beside it later without changing them.
//
// Its thinking is turned off: left on, it uses up the whole answer and many times the allowance.
export const MODEL = "@cf/google/gemma-4-26b-a4b-it";
// Neurons per token, from Cloudflare's price list on 2026-12-30.
// https://developers.cloudflare.com/workers-ai/platform/pricing/
const NEURONS_IN = 9091 / 1e6;
const NEURONS_OUT = 27273 / 1e6;

// The most a call can cost, charged to the day's budget before the call is made. A token is
// about four letters; three is used here so that the estimate errs high.
export function worstCase(messages, maxOut) {
  const letters = messages.reduce((sum, message) => sum + message.content.length, 0);
  return Math.ceil((letters / 3) * NEURONS_IN + maxOut * NEURONS_OUT);
}

// Asks the model and answers { text, neurons }: what it wrote and what the call really cost,
// or neurons null when Cloudflare did not say. `options` say who pays (pay.js). Throws when the call fails.
export async function gemma(env, messages, maxOut, options) {
  const result = await env.AI.run(MODEL, {
    messages,
    max_tokens: maxOut,
    temperature: 0.3,
    chat_template_kwargs: { enable_thinking: false },
  }, options);
  const used = result?.usage?.neurons;
  return {
    text: String(result?.choices?.[0]?.message?.content ?? result?.response ?? "").trim(),
    neurons: typeof used === "number" && Number.isFinite(used) ? Math.ceil(used) : null,
  };
}
