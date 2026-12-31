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
// One visitor may use at most this much: about an hour of talk. A stranger with a script
// cannot spend the whole day's allowance from one address.
export const VISITOR_CAP = 3000;

// Whether a model call failed because Cloudflare says the account's own free allowance is gone.
// That can happen before Hemi's counter is full: other work in the account counts too, and on
// 2026-12-31 Cloudflare still seemed to count work from 18 hours before, across midnight UTC.
export const allowanceGone = (error) => /\b(4006|3036)\b|daily free allocation/i.test(String(error?.message ?? error));

const GROUPS = { words: "words", "think-live": "think", "think-plan": "think", prompt: "write", sum: "write" };
// "write" is writing for a person who asked, such as a summary or a prompt. It is
// counted apart from thinking and shares thinking's cap.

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

// Charges `neurons` of work of this kind to this visitor. Answers false, and charges nothing,
// when that would pass the day's cap, the cap that thinking and writing share or the visitor's cap.
export async function spend(store, now, kind, neurons, visitor) {
  const group = GROUPS[kind];
  if (!group || !(neurons > 0) || !Number.isFinite(neurons)) return false;
  const spent = await today(store, now);
  const mine = (await store.get(`visitor:${visitor}`)) ?? 0;
  if (spent.words + spent.think + spent.write + neurons > DAY_CAP) return false;
  if (group !== "words" && spent.think + spent.write + neurons > THINK_CAP) return false;
  if (mine + neurons > VISITOR_CAP) return false;
  spent[group] += neurons;
  await store.put("spent", spent);
  await store.put(`visitor:${visitor}`, mine + neurons);
  return true;
}

// After a call, replaces what was charged with what the work really cost. A call that failed
// cost nothing, so its `actual` is 0.
export async function correct(store, now, kind, estimate, actual, visitor) {
  const group = GROUPS[kind];
  if (!group || !Number.isFinite(estimate) || !Number.isFinite(actual) || actual < 0) return;
  const spent = await today(store, now);
  const mine = (await store.get(`visitor:${visitor}`)) ?? 0;
  spent[group] = Math.max(0, spent[group] + actual - estimate);
  await store.put("spent", spent);
  await store.put(`visitor:${visitor}`, Math.max(0, mine + actual - estimate));
}

// How much of the day is used, for the people who run Hemi. No visitor is named.
export async function used(store, now) {
  return { day: day(now), ...(await today(store, now)), cap: DAY_CAP };
}
