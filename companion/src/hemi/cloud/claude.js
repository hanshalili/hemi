// Claude, made by Anthropic, writes Hemi's summaries, prompts and first versions for the owner only.
//
// Hemi pays for each call from credit bought at Cloudflare, so there is no Anthropic key to
// hold. Because hemi.computer is public, two things stand between a stranger and that credit:
// the owner's code, a secret on Cloudflare that never reaches the page's files, and a daily
// limit in dollars (budget.js). The gateway named here carries a limit of its own as well.
export const MODEL = "anthropic/claude-opus-5.6";
// Anthropic keeps what this model reads and writes for 30 days, whoever asks
// (https://support.claude.com/articles/15425996-data-retention-practices-for-covered-models/), so
// it has a gateway of its own. The gateway "hemi" uses only models that keep nothing.
export const GATEWAY = "hemi-opus";
// Dollars per token are the same as millionths of a dollar per million tokens, so these are
// millionths of a dollar for one token: $4 in and $20 out per million, looked up 2026-12-31.
// https://developers.cloudflare.com/ai/models/anthropic/claude-opus-5.6/
const IN = 4;
const OUT = 20;
// Claude thinks before it writes, and the thinking counts as writing.
export const MAX_OUT = 4000;
const LEAST_CODE = 12;

// The most a call can cost, in millionths of a dollar. Three letters to a token errs high.
export const worstCase = (messages, maxOut = MAX_OUT) =>
  Math.ceil((messages.reduce((sum, { content }) => sum + content.length, 0) / 3) * IN + maxOut * OUT);

// Asks Claude and answers { text, cost }, with cost null when it was not said.
export async function claude(env, messages, maxOut = MAX_OUT) {
  const [system, ...rest] = messages;
  const result = await env.AI.run(
    MODEL,
    { max_tokens: maxOut, system: system.content, messages: rest, output_config: { effort: "low" } },
    // The words are not written to the gateway's log, and no answer is kept to be reused.
    { gateway: { id: GATEWAY, collectLog: false, skipCache: true } },
  );
  const { input_tokens: read, output_tokens: wrote } = result?.usage ?? {};
  const whole = result?.stop_reason === "end_turn";
  return {
    text: whole ? (result.content ?? []).filter(({ type }) => type === "text").map(({ text }) => text).join("").trim() : "",
    cost: Number.isFinite(read) && Number.isFinite(wrote) ? Math.ceil(read * IN + wrote * OUT) : null,
  };
}

const scrambled = async (text) => new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));

// Whether the request carries the owner's code: "yes", "no" when it carries none or a wrong
// one, "locked" after too many wrong ones today. Without a code on the server nobody is the owner.
export async function owner(request, env, budget) {
  const said = request.headers.get("x-hemi-owner");
  const code = typeof env.OWNER_CODE === "string" ? env.OWNER_CODE.trim() : "";
  if (!said || code.length < LEAST_CODE) return "no";
  if (await budget.locked()) return "locked";
  const [a, b] = await Promise.all([scrambled(said.trim()), scrambled(code)]);
  // Every byte is looked at, so how long this takes says nothing about the code.
  if (a.reduce((sum, byte, at) => sum | (byte ^ b[at]), 0) === 0) return "yes";
  await budget.wrongCode();
  return "no";
}

// POST /api/owner: tells the page whether the code it holds is right. Spends nothing.
export async function checkOwner(request, env, budget) {
  const answer = (body, status) => Response.json(body, { status, headers: { "cache-control": "no-store" } });
  if (request.method !== "POST") return answer({ problem: "post-only" }, 405);
  const is = await owner(request, env, budget);
  return is === "yes" ? answer({ owner: true }, 200) : answer({ problem: is === "locked" ? "locked" : "wrong-code" }, 403);
}
