// The written chat with Hemi: what is sent with a question, and what an answer changes.
//
// A chat is either a session of its own (`talk`: its lines are the person's and Hemi's messages), or
// it belongs to a recorded session (`chat`), whose words then go along with each question so that
// Hemi can answer about them. They are sent only when the person presses Send, to Hemi's server on
// Cloudflare (cloud/chat.js), and a line under the box says so.
import { ownerHeaders } from "./claude.js";
import { parted } from "./tidy.js";

// Characters of a session's words that go along: about half an hour of talk. Longer ones cost too
// much of the day's free share for every question, so only the closest parts are sent.
const MOST = 24_000;
const EACH = 1000; // characters of one earlier message
const EARLIER = 12; // messages

const SMALL = new Set("a an and are as at be but by can could did do does for from had has have hemi how i if in is it its me my not of on or our said say says she so that the their them then there they this to us was we were what when where which who why will with would you your".split(" "));
const mainWords = (text) => text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((word) => word && !SMALL.has(word)).map((word) => word.replace(/(ing|ed|es|s)$/, ""));

// The turns to send with a question, in order. A long session gives the lines that share the most
// words with the question, a rare word counting for more, each with the lines around it.
export function closest(turns, question, most = MOST) {
  const size = (turn) => turn.text.length + (turn.speaker?.length ?? 0) + 8;
  if (turns.reduce((sum, turn) => sum + size(turn), 0) <= most) return { turns, partly: false };
  const words = turns.map((turn) => new Set(mainWords(`${turn.speaker ?? ""} ${turn.text}`)));
  const asked = [...new Set(mainWords(question))].map((word) => {
    const often = words.filter((line) => line.has(word)).length;
    return { word, weight: often ? Math.log(1 + turns.length / often) : 0 };
  });
  const order = words.map((line, at) => ({ at, score: asked.reduce((sum, { word, weight }) => sum + (line.has(word) ? weight : 0), 0) })).sort((a, b) => b.score - a.score || a.at - b.at);
  const taken = new Set();
  let left = most;
  const take = (at) => {
    if (!turns[at] || taken.has(at) || size(turns[at]) > left) return;
    taken.add(at);
    left -= size(turns[at]);
  };
  // How it began says what it was about.
  for (const at of [0, 1, 2]) take(at);
  for (const { at, score } of order) {
    for (const near of score ? [at, at + 1, at - 1, at + 2, at - 2] : [at]) take(near);
  }
  return { turns: turns.filter((_, at) => taken.has(at)), partly: true };
}

export const messagesOf = (conversation) => (conversation.talk ? conversation.turns.map((turn) => ({ by: turn.by ?? "you", text: turn.text })) : conversation.chat);

// What goes to the server. The last message is the question.
export function toAsk(conversation, background = null) {
  const messages = messagesOf(conversation);
  const message = messages.at(-1).text;
  const said = messages.slice(0, -1).slice(-EARLIER).map(({ by, text }) => ({ by, text: text.slice(0, EACH) }));
  const { notes, made, talk } = conversation;
  // "And why?" means something only with the question before it.
  const about = [message, ...said.slice(-2).map(({ text }) => text)].join(" ");
  const { turns, partly } = talk ? { turns: [], partly: false } : closest(conversation.turns.filter((turn) => turn.text.trim()), about);
  const body = {
    message, said,
    ...(turns.length ? { turns: turns.map((turn) => ({ who: turn.speaker || (turn.note ? "Note" : ""), text: turn.text })) } : {}),
    ...(partly ? { partly } : {}),
    ...(notes ? { notes: { summary: notes.summary, steps: notes.steps, decided: notes.decided, open: notes.open, points: notes.points, prompt: parted(made.prompt)[0] } } : {}),
    ...(background ? { background } : {}),
  };
  return { body, turns };
}

// When the free share starts again, in the person's own time.
const again = (now) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
const PROBLEMS = {
  "used-up": (tellTime, now) => `Today's free chat is used up. It starts again at ${tellTime(again(now))}. Your chat is saved here.`,
  "too-long": () => "That is too long to send in one go. Try a shorter message.",
};
const FAILED = "Hemi did not answer. Try again in a moment.";

// Answers { say, lines, change, make, by }, with `lines` the ids of the turns the answer rests on, or
// { problem } with words to show the person.
export async function askHemi(conversation, tellTime, background = null, ask = fetch, now = new Date()) {
  const { body, turns } = toAsk(conversation, background);
  try {
    const response = await ask("/api/chat", {
      method: "POST",
      headers: { "content-type": "application/json", ...ownerHeaders() },
      body: JSON.stringify(body),
    });
    const got = await response.json().catch(() => ({}));
    if (!response.ok || typeof got.say !== "string" || !got.say.trim()) return { problem: PROBLEMS[got.problem]?.(tellTime, now) ?? FAILED };
    const lines = (Array.isArray(got.lines) ? got.lines : []).map((at) => turns[at]?.id).filter(Boolean);
    return { say: got.say.trim(), lines, change: got.change ?? null, make: got.make === true, by: got.by };
  } catch {
    return { problem: FAILED };
  }
}

// The parts of a session that chat can change, and their names on the page.
export const PARTS = { summary: "Summary", steps: "Next steps", prompt: "Your prompt" };
const read = { summary: ({ notes }) => notes.summary, steps: ({ notes }) => notes.steps, prompt: ({ made }) => made.prompt };
const put = {
  summary: ({ notes }, value) => { notes.summary = value; },
  steps: ({ notes }, value) => { notes.steps = value; },
  prompt: ({ made }, value) => { made.prompt = value; },
};

// Puts the new parts into the session and answers how those parts were before, or null when nothing
// changed. The words that were really said stay under a changed prompt.
export function applyChange(conversation, change) {
  if (!conversation.notes || !change) return null;
  const before = {};
  for (const part of Object.keys(PARTS)) {
    let value = change[part];
    if (part === "steps" ? !Array.isArray(value) || !value.length : typeof value !== "string" || !value.trim()) continue;
    if (part === "steps") value = value.map((step) => ({ text: String(step?.text ?? "").trim(), by: String(step?.by ?? "").trim() })).filter((step) => step.text);
    if (part === "prompt") {
      const said = parted(conversation.made.prompt)[1];
      value = said ? `${value.trim()}\n\n${said}` : value.trim();
    }
    before[part] = read[part](conversation);
    put[part](conversation, value);
  }
  return Object.keys(before).length ? before : null;
}

// The one change that can be put back: the last that still stands, so that putting it back never
// brings an older version of something newer.
export const lastChange = (conversation) => (conversation.talk ? conversation.turns : conversation.chat).findLast((one) => one.before && !one.undone) ?? null;
export function undo(conversation) {
  const message = lastChange(conversation);
  if (!message || !conversation.notes) return false;
  for (const [part, value] of Object.entries(message.before)) put[part](conversation, value);
  message.undone = true;
  return true;
}
