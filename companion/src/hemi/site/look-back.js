// Looks through the person's earlier sessions for what a question in the chat is about, such as
// "what did Ben say about the paint last month?".
//
// The search itself runs here, on the device. Hemi's AI only says which words and days to look for.
// The few lines that fit best then go along with the question, once, so that it can answer.
import { inPieces, nameOf } from "./library.js";
import { bestFirst } from "./match.js";

const SESSIONS = 5; // at most, from one search
const ROOM = 3500; // characters of them, all together
const FIRST = 1800; // of those, for the session that fits best
const OTHERS = 900;
const LONGEST_LINE = 450;
const CLOSE = 0.35; // a session with less than this share of the best one's score is noise

const dayOf = (moment) => {
  const date = new Date(moment);
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map((part) => String(part).padStart(2, "0")).join("-");
};

// Whether a session may be looked through: only when Hemi's AI has read it before. What was kept from
// the AI, because someone said stop or the sound stays on the device, stays kept from it here too.
export const canLookIn = ({ talk, notes, chat = [] }) => Boolean(talk || notes || chat.length);

// Everything in a session that can hold the answer, in the order in which someone would read it.
// Only what was said or typed has an `id`, because only that can be shown in its place.
function piecesOf({ notes, turns, chat = [], talk }) {
  const written = notes ? [
    { who: "Hemi's summary", text: notes.summary }, ...notes.steps.map((step) => ({ who: "Next step", text: step.by ? `${step.text} (${step.by})` : step.text })),
    ...notes.decided.map((text) => ({ who: "Decided", text })), ...notes.open.map((text) => ({ who: "Still open", text })), ...notes.points.map((text) => ({ who: "Noted", text })),
  ] : [];
  const said = turns.map((turn) => ({ id: turn.id, who: talk ? (turn.by === "hemi" ? "Hemi" : "You") : nameOf(turn), text: turn.text }));
  return [...written, ...said, ...chat.map(({ id, by, text }) => ({ id, who: by === "hemi" ? "Hemi" : "You", text }))].filter(({ text }) => text.trim());
}

// Of a long line only the part that fits best.
function cut(text, words) {
  if (text.length <= LONGEST_LINE) return text;
  const parts = inPieces(text, LONGEST_LINE).map((part) => part.trim());
  return `… ${parts[bestFirst(parts, words)[0].at]} …`;
}

// The pieces to send of one session: the summary, which says what the rest is about, and then the
// best ones, each with the line before and after it. Without words to look for, its beginning.
function best(pieces, scores, words, room) {
  const taken = new Map();
  let left = room;
  const take = (at) => {
    if (!pieces[at] || taken.has(at)) return;
    const text = cut(pieces[at].text, words);
    if (text.length > left) return;
    taken.set(at, { ...pieces[at], text });
    left -= text.length;
  };
  if (!pieces[0].id) take(0);
  const order = pieces.map((_, at) => at).sort((a, b) => scores[b] - scores[a] || a - b);
  for (const at of order) {
    if (!words) take(at);
    else if (scores[at]) for (const near of [at, at + 1, at - 1]) take(near);
  }
  return [...taken].sort(([a], [b]) => a - b).map(([, piece]) => piece);
}

// The sessions that fit, the best first: [{ id, title, day, lines: [{ who, text, id }] }]. `wanted`
// is what the AI asked for, { words, from, to }, with days such as "2026-12-31", and any may be "".
// The AI gets a day wrong now and then, and someone can have used other words than it looks for. So
// when the words fit much better on other days, those sessions come first and the named days after.
export function lookBack(sessions, { words, from, to }) {
  if (!words && !from && !to) return [];
  const days = sessions.map((session) => ({ session, day: dayOf(session.startedAt), pieces: piecesOf(session) }))
    .filter(({ pieces }) => pieces.length)
    .sort((a, b) => b.session.startedAt.localeCompare(a.session.startedAt));
  const scored = (texts) => bestFirst(texts, words).sort((a, b) => a.at - b.at).map(({ score }) => score);
  const all = scored(days.flatMap(({ pieces }) => pieces.map(({ who, text }) => `${who} ${text}`)));
  // A session counts as a whole too: who said it and what it was about can stand in different lines.
  const whole = scored(days.map(({ session, pieces }) => [session.title, ...pieces.map(({ who, text }) => `${who} ${text}`)].join(" ")));
  let start = 0;
  const ranked = days.map((one, at) => {
    const scores = all.slice(start, start += one.pieces.length);
    return { ...one, scores, score: whole[at] + Math.max(...scores) };
  });
  const topOf = (some) => Math.max(0, ...some.map(({ score }) => score));
  const fitting = (some) => some.filter(({ score }) => score && score >= topOf(some) * CLOSE).sort((a, b) => b.score - a.score);
  const named = from || to ? ranked.filter(({ day }) => day >= from && (!to || day <= to)) : [];
  const then = topOf(named) ? fitting(named) : named;
  const chosen = named.length && topOf(named) >= topOf(ranked) * CLOSE ? then : [...fitting(ranked).filter((one) => !named.includes(one)), ...then];
  let left = ROOM;
  const found = [];
  for (const { session, day, pieces, scores, score } of chosen.slice(0, SESSIONS)) {
    const lines = best(pieces, scores, score ? words : "", Math.min(left, found.length ? OTHERS : FIRST));
    if (!lines.length) continue;
    found.push({ id: session.id, title: session.title, day, lines });
    left -= lines.reduce((sum, { text }) => sum + text.length, 0);
  }
  return found;
}

// The line of a session that an answer came from: the one that shares most with it. Null when only
// Hemi's own notes were found.
export function sourceOf({ lines }, answer) {
  const said = lines.filter(({ id }) => id);
  return said.length ? said[bestFirst(said.map(({ who, text }) => `${who} ${text}`), answer)[0].at].id : null;
}
