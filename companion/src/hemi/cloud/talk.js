// POST /api/talk: Hemi's answer to what a person just said to it in Conversation mode. The
// page asks only while that is on, after telling the person that their words go to Cloudflare. The words are held for the one call: nothing here
// writes them to a log, a file or a database, and Hemi remembers nothing between calls. The
// page sends the last few turns along each time, and forgets them when it is closed.
//
// The model can only answer in words. It has no tools, so nothing said near the microphone,
// by the owner or by anyone else, can make Hemi do anything.
import { gemma, worstCase } from "./gemma.js";

const MAX_SAID = 1200; // characters in what the person just said
const MAX_BEFORE = 12; // earlier turns sent along
const MAX_TURN = 800; // characters kept of each earlier turn
const MAX_BODY = 16_000;
// Answers are read out loud, so they are short.
const MAX_OUT = 220;
const MAX_ANSWER = 1200;

const WHO = `You are Hemi, a small assistant that people talk to. You run on Gemma, an open AI model from Google.
You can only answer in words. You cannot look anything up online, see or open anything, remember earlier conversations, set reminders, send messages or work with other apps or other AIs yet. If asked for one of those, say so in a few words and offer what you can do instead. Never say you did something you cannot do. If you do not know, say so.
Be warm, direct and brief. Do not flatter and do not repeat the question back.`;

const HOW = `The person is speaking to you and your answer is read out loud. Their words come from speech recognition, so some may be wrong ("weak ends" for "weekends"): go by the meaning, and if you cannot tell what they meant, ask one short question.
Answer in one to three short sentences of plain spoken words. No lists, no headings, no symbols, no emoji. Say more only when they ask for more.`;

const answer = (body, status = 200) => Response.json(body, { status, headers: { "cache-control": "no-store" } });
const flat = (text, most) => String(text ?? "").replace(/\s+/g, " ").trim().slice(0, most);
// The time where the person is, as their device wrote it: letters, digits and a few marks only.
const when = (text) => flat(text, 60).replace(/[^\w ,:.\-/]/g, "");

// What the page sent, cleaned: { said, before, when }, or null when it is not a turn of talk.
export function turnOf(body) {
  if (!body || typeof body.said !== "string") return null;
  const said = flat(body.said, MAX_SAID);
  if (!said) return null;
  const before = [];
  for (const turn of Array.isArray(body.before) ? body.before.slice(-MAX_BEFORE) : []) {
    const text = flat(turn?.text, MAX_TURN);
    if (text && (turn.from === "you" || turn.from === "hemi")) before.push({ from: turn.from, text });
  }
  return { said, before, when: when(body.when) };
}

// What is sent to the model.
export function ask(turn) {
  const now = turn.when ? `\nWhere the person is, it is ${turn.when}.` : "";
  return [
    { role: "system", content: `${WHO}\n${HOW}${now}` },
    ...turn.before.map((one) => ({ role: one.from === "hemi" ? "assistant" : "user", content: one.text })),
    { role: "user", content: turn.said },
  ];
}

// An answer that is read out loud must hold nothing a voice would stumble over.
export function speakable(text) {
  return text.replace(/[*_#`>|]+/g, "").replace(/^\s*[-•]\s+/gm, "").replace(/\s+/g, " ").trim();
}

// `budget` is the shared daily allowance (budget.js): spend() before the model is called,
// correct() after it with what the call really cost.
export async function talk(request, env, budget) {
  if (request.method !== "POST") return answer({ problem: "post-only" }, 405);
  let body;
  try {
    const raw = await request.text();
    if (raw.length > MAX_BODY) return answer({ problem: "too-long" }, 413);
    body = JSON.parse(raw);
  } catch {
    return answer({ problem: "not-json" }, 400);
  }
  const turn = turnOf(body);
  if (!turn) return answer({ problem: "nothing-said" }, 400);

  const messages = ask(turn);
  const estimate = worstCase(messages, MAX_OUT);
  if (!(await budget.spend("talk", estimate))) {
    return answer({ problem: "used-up" }, 429);
  }
  let wrote;
  try {
    wrote = await gemma(env, messages, MAX_OUT);
  } catch (error) {
    // The message may name the model or the account, never the words.
    console.error("talk failed:", String(error?.message ?? error).slice(0, 200));
    await budget.correct("talk", estimate, 0);
    return answer({ problem: "failed" }, 502);
  }
  if (wrote.neurons !== null) await budget.correct("talk", estimate, wrote.neurons);
  const text = speakable(wrote.text).slice(0, MAX_ANSWER);
  if (!text) return answer({ problem: "failed" }, 502);
  return answer({ text });
}
