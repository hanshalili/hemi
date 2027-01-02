// The hard stop for everything Hemi's server asks an AI model to do.
//
// Cloudflare gives an account 10,000 "neurons" of AI work a day at no charge. Every route
// charges its work here before it calls a model, and is refused once the day's share is used,
// so Hemi cannot run up a bill however many people open it. The counts start again at midnight
// UTC, when Cloudflare's own allowance does.
//
// This file is plain arithmetic over a small store, so that tests can run it without Cloudflare.
// worker.js wraps it in the one object that holds the counts.

// A little under Cloudflare's 10,000, because the cost of a call is partly an estimate.
export const DAY_CAP = 9000;
// Everything a text model does, thinking about a session and writing for a person who asked,
// may together use at most this much, so that it can never starve the transcript: at least
// 6,000 of the day's neurons, about two hours of talk, stay for the words.
export const THINK_CAP = 3000;
// One visitor may have at most this much written down: about an hour of talk. A stranger with a
// script cannot spend the whole day's allowance from one address.
export const VISITOR_CAP = 3000;
// What one visitor may use of thinking and writing is counted apart from that. Otherwise the longest
// recordings, which are worth a summary most, would be the ones that never get one.
export const WRITE_VISITOR_CAP = 1000;

// Hemi hears a recording twice in the cloud: roughly while people talk, and properly after Stop.
// The rough words may use only this much, so that the proper ones are never what runs out:
// about 20 minutes of talk for one visitor, and an hour for everyone together.
export const LIVE_CAP = 3000;
export const LIVE_VISITOR_CAP = 1000;

// Chat is counted inside what thinking and writing share, and has a smaller share of its own, so
// that a long chat cannot use up the summaries and prompts that come after a recording. Measured on
// 2027-01-01, an answer took 5 to 6 neurons at the start of a new chat, 10 to 17 about a short
// session and 63 about a long one. architecture.md says how many answers that is.
export const CHAT_CAP = 1200;
export const CHAT_VISITOR_CAP = 400;

// Whether a model call failed because Cloudflare says the account's own free allowance is gone.
// That can happen before Hemi's counter is full: other work in the account counts too, and on
// 2026-12-31 Cloudflare still seemed to count work from 18 hours before, across midnight UTC.
export const allowanceGone = (error) => /\b(4006|3036)\b|daily free allocation/i.test(String(error?.message ?? error));

// "write" is writing for a person who asked, such as a summary or a prompt. It is
// counted apart from thinking and shares thinking's cap.
const GROUPS = { words: "words", "words-live": "words", "think-live": "think", "think-plan": "think", prompt: "write", sum: "write", build: "write", chat: "write" };
// The shares each kind of work is counted in: what everyone together may use, and what one visitor may.
const SPOKEN = { key: "visitor", each: VISITOR_CAP };
const LIVE = { key: "live", all: LIVE_CAP, each: LIVE_VISITOR_CAP };
const WRITTEN = { key: "written", each: WRITE_VISITOR_CAP };
const CHAT = { key: "chat", all: CHAT_CAP, each: CHAT_VISITOR_CAP };
const sharesOf = (kind) => (kind === "words" ? [SPOKEN] : kind === "words-live" ? [LIVE] : kind === "chat" ? [WRITTEN, CHAT] : [WRITTEN]);

// What Claude may cost in a day, in millionths of a dollar: 50 cents. Only the owner can spend it.
export const MONEY_CAP = 500_000;
// Of that, chat may cost at most this much: 20 cents. Gemma answers after that.
export const CHAT_MONEY_CAP = 200_000;
// Wrong owner's codes one visitor may send in a day.
export const GUESSES = 10;

const day = (now) => new Date(now).toISOString().slice(0, 10);

// The counts belong to one day. On a new day everything from the day before is deleted,
// including the scrambled visitor addresses.
async function today(store, now) {
  if ((await store.get("day")) !== day(now)) {
    await store.deleteAll();
    await store.put("day", day(now));
  }
  // A count kept by an earlier version of this file has no "write" yet.
  return { words: 0, think: 0, write: 0, ...(await store.get("spent")) };
}

// Where the counts of these shares are kept, with the cap of each.
const countsOf = (kind, visitor) => sharesOf(kind).flatMap(({ key, all, each }) => [
  ...(all ? [{ at: key, cap: all }] : []),
  { at: `${key}:${visitor}`, cap: each },
]);

// Charges `neurons` of work of this kind to this visitor. Answers false, and charges nothing,
// when that would pass the day's cap, the cap that thinking and writing share, or a share that this
// kind of work is counted in.
export async function spend(store, now, kind, neurons, visitor) {
  const group = GROUPS[kind];
  if (!group || !(neurons > 0) || !Number.isFinite(neurons)) return false;
  const spent = await today(store, now);
  if (spent.words + spent.think + spent.write + neurons > DAY_CAP) return false;
  if (group !== "words" && spent.think + spent.write + neurons > THINK_CAP) return false;
  const counts = countsOf(kind, visitor);
  for (const one of counts) {
    one.now = ((await store.get(one.at)) ?? 0) + neurons;
    if (one.now > one.cap) return false;
  }
  spent[group] += neurons;
  await store.put("spent", spent);
  for (const one of counts) await store.put(one.at, one.now);
  return true;
}

// After a call, replaces what was charged with what the work really cost. A call that failed
// cost nothing, so its `actual` is 0.
export async function correct(store, now, kind, estimate, actual, visitor) {
  const group = GROUPS[kind];
  if (!group || !Number.isFinite(estimate) || !Number.isFinite(actual) || actual < 0) return;
  const spent = await today(store, now);
  const put = (used) => Math.max(0, used + actual - estimate);
  spent[group] = put(spent[group]);
  await store.put("spent", spent);
  for (const { at } of countsOf(kind, visitor)) await store.put(at, put((await store.get(at)) ?? 0));
}

// Charges money for a call to Claude. Answers false, and charges nothing, past the day's cap,
// or past chat's part of it.
export async function spendMoney(store, now, amount, kind = "") {
  if (!(amount > 0) || !Number.isFinite(amount)) return false;
  await today(store, now);
  const spent = (await store.get("money")) ?? 0;
  if (spent + amount > MONEY_CAP) return false;
  if (kind === "chat") {
    const chat = (await store.get("money:chat")) ?? 0;
    if (chat + amount > CHAT_MONEY_CAP) return false;
    await store.put("money:chat", chat + amount);
  }
  await store.put("money", spent + amount);
  return true;
}

export async function correctMoney(store, now, estimate, actual, kind = "") {
  if (!Number.isFinite(estimate) || !Number.isFinite(actual) || actual < 0) return;
  await today(store, now);
  await store.put("money", Math.max(0, ((await store.get("money")) ?? 0) + actual - estimate));
  if (kind === "chat") await store.put("money:chat", Math.max(0, ((await store.get("money:chat")) ?? 0) + actual - estimate));
}

export async function wrongCode(store, now, visitor) {
  await today(store, now);
  await store.put(`guesses:${visitor}`, ((await store.get(`guesses:${visitor}`)) ?? 0) + 1);
}

export async function locked(store, now, visitor) {
  await today(store, now);
  return ((await store.get(`guesses:${visitor}`)) ?? 0) >= GUESSES;
}

// How much of the day is used, for the people who run Hemi. No visitor is named.
export async function used(store, now) {
  return { day: day(now), ...(await today(store, now)), cap: DAY_CAP, money: (await store.get("money")) ?? 0 };
}
