// The written chat with Hemi: what is sent with a question, and what an answer changes.
//
// A chat is either a session of its own (`talk`: its lines are the person's and Hemi's messages), or
// it belongs to a recorded session (`chat`), whose words then go along with each question so that
// Hemi can answer about them. They are sent only when the person presses Send, to Hemi's server on
// Cloudflare (cloud/chat.js), and a line under the box says so.
import { ownerHeaders } from "./claude.js";
import { lookBack, sourceOf } from "./look-back.js";
import { bestFirst } from "./match.js";
import { forQuestion } from "./memory.js";
import { parted, startsAgain } from "./tidy.js";
import { authorize, dayOfCount, readCard, readPages, readSearch, saysYes, timeNow, today } from "./tools.js";

// Characters of a session's words that go along: about half an hour of talk. Longer ones cost too
// much of the day's free share for every question, so only the closest parts are sent.
const MOST = 24_000;
// The longest message that goes as one. Anything longer is something to read, and begins a session.
export const LONGEST_MESSAGE = 12_000; // characters, as in cloud/chat.js
const MOST_SAID = 12_000; // characters of the chat before the question
const OPENING = 3000; // of those, kept for the first message
const MESSAGES = 100; // before the question, at most
const PREPARED = 2; // of Hemi's last answers that had cards, whose cards go along
const BEFORE_SEARCH = 6; // messages that go along with a search of the web

// The turns to send with a question, in order. A long session gives the lines that share the most
// words with the question, a rare word counting for more, each with the lines around it.
export function closest(turns, question, most = MOST) {
  const size = (turn) => turn.text.length + (turn.speaker?.length ?? 0) + 8;
  if (turns.reduce((sum, turn) => sum + size(turn), 0) <= most) return { turns, partly: false };
  const order = bestFirst(turns.map((turn) => `${turn.speaker ?? ""} ${turn.text}`), question);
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

export const messagesOf = (conversation) => (conversation.talk ? conversation.turns.map((turn) => ({ ...turn, by: turn.by ?? "you" })) : conversation.chat);

const CUT = " […]";
// What was written before the question: the newest messages that there is room for, and always the
// first one, because that is where the person said what the chat is about.
function earlier([first, ...rest]) {
  if (!first) return [];
  const room = Math.min(first.text.length, OPENING);
  let left = MOST_SAID - room;
  const kept = [];
  for (const { by, text, cards } of rest.slice(1 - MESSAGES).reverse()) {
    if (text.length > left) {
      // A long one that no longer fits is worth more cut off than left out.
      if (left > 500) kept.unshift({ by, text: text.slice(0, left) + CUT });
      left = 0;
      break;
    }
    left -= text.length;
    const along = cards ? JSON.stringify(cards).length : 0;
    kept.unshift({ by, text, ...(cards && along <= left ? { cards } : {}) });
    left -= along <= left ? along : 0;
  }
  return [{ by: first.by, text: first.text.length > room + left ? first.text.slice(0, room + left) + CUT : first.text }, ...kept];
}

// What goes to the server. The last message is the question. `tools` is what Hemi can use here:
// { memory, sessions, now, found }, with the other sessions of the person, and what was found in those
// when this is asked for the second time. Without it the answer is words only.
export function toAsk(conversation, background = null, tools = null) {
  const all = messagesOf(conversation);
  const prepared = tools ? all.filter(({ cards }) => cards?.length).slice(-PREPARED) : [];
  const messages = all.map((one) => ({ by: one.by, text: one.text, ...(prepared.includes(one) ? { cards: one.cards.map(readCard).filter(Boolean) } : {}) }));
  const message = messages.pop().text;
  const said = earlier(messages);
  const { notes, made, talk } = conversation;
  // "And why?" means something only with the question before it.
  const about = [message, ...said.slice(-2).map(({ text }) => text)].join(" ");
  const last = lastChange(conversation);
  const { turns, partly } = talk ? { turns: [], partly: false } : closest(conversation.turns.filter((turn) => turn.text.trim()), about);
  const body = {
    message, said,
    ...(turns.length ? { turns: turns.map((turn) => ({ who: turn.speaker || (turn.note ? "Note" : ""), text: turn.text })) } : {}),
    ...(partly ? { partly } : {}),
    ...(notes ? { notes: { summary: notes.summary, steps: notes.steps, decided: notes.decided, open: notes.open, points: notes.points, prompt: read.prompt(conversation) } } : {}),
    ...(last ? { undo: Object.keys(last.before) } : {}),
    ...(background ? { background } : {}),
  };
  const facts = tools ? forQuestion(tools.memory, about) : [];
  if (tools) {
    const { memory, sessions, now, found } = tools;
    Object.assign(body, {
      now: { day: today(now), time: timeNow(now) },
      web: true, // this page can show the words of a search and wait for the press
      // "On Thursday" in a recording counts from the day of the recording.
      ...(turns.length ? { day: today(new Date(conversation.startedAt)) } : {}),
      ...(memory.on && memory.available ? { facts: facts.map(({ text }) => text) } : {}),
      ...(sessions.length ? { others: sessions.length } : {}),
      ...(found ? { found: found.map(({ title, day, lines }) => ({ title, day, lines: lines.map(({ who, text }) => ({ who, text })) })) } : {}),
    });
  }
  return { body, turns, facts };
}

const PROBLEMS = {
  "used-up": (now) => `Today's free chat is used up. It starts again ${startsAgain(now)}. Your chat is saved here.`,
  "too-long": () => "That is too long to send in one go. Try a shorter message.",
};
const FAILED = "Hemi did not answer. Try again in a moment.";
const SEARCH_FAILED = "The search did not work. Try again in a moment.";

const list = (value) => (Array.isArray(value) ? value : []);

// Answers { say, lines, change, undo, make, by, cards, web, remember, forget, knew, sources, searched },
// or { problem } with words to show the person. `lines` are the ids of the turns the answer rests on, `undo`
// says that the last change is to be put back, `cards` is what Hemi prepared, `web` the search that it
// offers, `remember` and `forget` what it proposes about the person, out of the `knew` facts it was shown,
// and `sources` the lines in other sessions that an answer came from, when it `searched` those.
//
// `tools` is as in toAsk, and `looking` in it is called when Hemi goes through the other sessions.
export async function askHemi(conversation, background = null, ask = fetch, now = new Date(), tools = null) {
  const send = async (found) => {
    const { body, turns, facts } = toAsk(conversation, background, tools && { ...tools, now, found });
    const response = await ask("/api/chat", {
      method: "POST",
      headers: { "content-type": "application/json", ...ownerHeaders() },
      body: JSON.stringify(body),
    });
    const got = await response.json().catch(() => ({}));
    const search = response.ok && !found && got.search;
    if (!search && (!response.ok || typeof got.say !== "string" || !got.say.trim())) return { problem: PROBLEMS[got.problem]?.(now) ?? FAILED };
    return { got, turns, facts, search };
  };
  try {
    let found = null;
    let sent = await send(null);
    // The person typed the question, so their sessions may be looked through, here and once.
    if (sent.search && authorize("lookBack", "owner_request") === "run") {
      tools.looking?.();
      const text = (value) => (typeof value === "string" ? value : "");
      found = lookBack(tools.sessions, { words: text(sent.search.words), from: text(sent.search.from), to: text(sent.search.to) });
      sent = await send(found);
    }
    if (sent.problem) return sent;
    const { got, turns, facts } = sent;
    return {
      say: got.say.trim(), lines: list(got.lines).map((at) => turns[at]?.id).filter(Boolean),
      change: got.change ?? null, undo: got.undo === true, make: got.make === true, by: got.by,
      cards: list(got.cards).map(readCard).filter(Boolean),
      web: readSearch({ words: got.web?.words, ...(got.web?.left === false ? { full: dayOfCount(now) } : {}) }),
      remember: list(got.remember).filter((one) => typeof one === "string"),
      forget: list(got.forget).map((at) => facts[at]).filter(Boolean), knew: facts.length,
      searched: found !== null,
      sources: list(got.sources).map((at) => found?.[at]).filter(Boolean).map((one) => ({ session: one.id, line: sourceOf(one, got.say) })),
    };
  } catch {
    return { problem: FAILED };
  }
}

// Searches the web once the person has pressed for it: for the words on the card under `message`, as
// they stand there now. The answer is to the question before that card, also when the chat has gone on.
// Nothing of a recording and nothing that Hemi knows about the person goes along.
//
// Answers { say, pages, check, by }, { full } when no search is left today, or { problem }.
export async function searchWeb(conversation, message, ask = fetch, now = new Date()) {
  const { words } = readSearch(message.web) ?? {};
  if (!words) return { problem: "Write the words to search for." };
  const all = messagesOf(conversation);
  const until = all.findIndex(({ id }) => id === message.id) + 1;
  const said = earlier(all.slice(0, until).slice(-BEFORE_SEARCH).map(({ by, text }) => ({ by, text })));
  try {
    const response = await ask("/api/chat", {
      method: "POST",
      headers: { "content-type": "application/json", ...ownerHeaders() },
      body: JSON.stringify({ now: { day: today(now), time: timeNow(now) }, message: words, web: words, said }),
    });
    const got = await response.json().catch(() => ({}));
    if (got.problem === "no-searches") return { full: dayOfCount(now) };
    // An answer without pages is from a server that did not search.
    if (!response.ok || !Array.isArray(got.pages) || typeof got.say !== "string" || !got.say.trim()) return { problem: SEARCH_FAILED };
    return { say: got.say.trim(), pages: readPages(got.pages), check: got.check === true, by: got.by };
  } catch {
    return { problem: SEARCH_FAILED };
  }
}

// Hemi's message with a search that is still to be done, when the person's answer to it is a plain yes.
export function agreedSearch({ talk, turns, chat }) {
  const [offer, reply] = (talk ? turns : chat).slice(-2);
  return readSearch(offer?.web) && !offer.web.done && reply && reply.by !== "hemi" && saysYes(reply.text) ? offer : null;
}

// The parts of a session that chat can change, and their names on the page.
export const PARTS = { summary: "Summary", steps: "Next steps", prompt: "Your prompt" };
// Of the prompt only the written part: the words that were really said stay under it.
const read = { summary: ({ notes }) => notes.summary, steps: ({ notes }) => notes.steps, prompt: ({ made }) => parted(made.prompt)[0] };
const put = {
  summary: ({ notes }, value) => { notes.summary = value; },
  steps: ({ notes }, value) => { notes.steps = value; },
  prompt: ({ made }, value) => { made.prompt = [parted(value)[0], parted(made.prompt)[1]].filter(Boolean).join("\n\n"); },
};

// The parts as they stand now. Asked again once an answer is there, it tells whether what the answer
// would change is still what Hemi was shown.
export const partsOf = (conversation) => (conversation.notes ? Object.fromEntries(Object.keys(PARTS).map((part) => [part, read[part](conversation)])) : {});
export const stillFits = (conversation, was, change) => {
  const now = partsOf(conversation);
  return Object.keys(change ?? {}).every((part) => now[part] === was[part]);
};

// Once a part is written again from the words, putting an older change back would bring back something
// older than what stands there. So those changes can no longer be undone.
export function forget(conversation, parts = Object.keys(PARTS)) {
  for (const one of conversation.talk ? conversation.turns : conversation.chat) {
    if (!one.before) continue;
    for (const part of parts) delete one.before[part];
    if (Object.keys(one.before).length) continue;
    delete one.before;
    delete one.undone;
  }
}

// Puts the new parts into the session and answers how those parts were before, or null when nothing
// changed.
export function applyChange(conversation, change) {
  if (!conversation.notes || !change) return null;
  const before = {};
  for (const part of Object.keys(PARTS)) {
    let value = change[part];
    if (part === "steps" ? !Array.isArray(value) || !value.length : typeof value !== "string" || !value.trim()) continue;
    if (part === "steps") value = value.map((step) => ({ text: String(step?.text ?? "").trim(), by: String(step?.by ?? "").trim() })).filter((step) => step.text);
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
