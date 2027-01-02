// The hard stop for everything Hemi's server asks an AI model to do.
//
// Cloudflare gives an account 10,000 "neurons" of AI work a day at no charge. After that, credit
// bought there in advance pays for a little more. Every route charges its work here before it calls
// a model, and is refused once the day's share is used, so Hemi cannot run up a bill however many
// people open it. The counts start again at midnight UTC, when Cloudflare's own allowance does. Only
// the count of what the credit has paid is kept.
//
// This file is plain arithmetic over a small store, so that tests can run it without Cloudflare.
// worker.js wraps it in the one object that holds the counts.

// The free part of a day. A little under Cloudflare's 10,000, because the cost of a call is partly an
// estimate.
export const DAY_CAP = 9000;
// What the credit may pay for after that, in neurons: 27.5 cents a day, and 3.99 dollars in all. A
// thousand neurons cost $0.011. https://developers.cloudflare.com/workers-ai/platform/pricing/
export const CREDIT_DAY_CAP = 25_000;
export const CREDIT_CAP = 363_000;
// Everything a text model does, thinking about a session and writing for a person who asked,
// may together use at most this much, so that it can never starve the transcript: at least
// 6,000 of the day's neurons, about two hours of talk, stay for the words. This cap and the other two
// for everyone together, LIVE_CAP and CHAT_CAP, are parts of the free day. What the credit may pay
// for is divided in the same way.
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
// that a long chat cannot use up the summaries and prompts that come after a recording. An answer
// takes about 12 neurons in a new chat, 20 about a short session and 70 about a long one
// (measurements.md). architecture.md says how many answers that is.
export const CHAT_CAP = 1200;
export const CHAT_VISITOR_CAP = 400;

// What each kind of work is counted in for everyone together. "write" is writing for a person who
// asked, such as a summary or a prompt. It is counted apart from thinking and shares thinking's cap.
const PARTS = {
  words: ["words"], "words-live": ["words", "live"], "think-live": ["think"], "think-plan": ["think"],
  prompt: ["write"], sum: ["write"], build: ["write"], chat: ["write", "chat"],
};
// What it is counted in for one visitor, with what one visitor may use of it in a day.
const WRITTEN = { name: "written", cap: WRITE_VISITOR_CAP };
const OWN = { words: [{ name: "visitor", cap: VISITOR_CAP }], "words-live": [{ name: "live", cap: LIVE_VISITOR_CAP }], chat: [WRITTEN, { name: "chat", cap: CHAT_VISITOR_CAP }] };
const ownOf = (kind, visitor) => (OWN[kind] ?? [WRITTEN]).map(({ name, cap }) => ({ at: `${name}:${visitor}`, cap }));

// What Claude may cost in a day, in millionths of a dollar: 50 cents. Only the owner can spend it.
export const MONEY_CAP = 500_000;
// Of that, chat may cost at most this much: 20 cents. Gemma answers after that.
export const CHAT_MONEY_CAP = 200_000;
// What searching the web may cost in a day, in millionths of a dollar: 5 cents for everyone together,
// and half of that for one visitor. web.js has the price of a search. Credit pays for it, but it is no
// AI work, so it is counted apart from CREDIT_CAP.
export const WEB_CAP = 50_000;
export const WEB_VISITOR_CAP = 25_000;
// Wrong owner's codes one visitor may send in a day.
export const GUESSES = 10;

const day = (now) => new Date(now).toISOString().slice(0, 10);
const HOUR = 3_600_000;

// The counts belong to one day. On a new day everything from the day before is deleted, including the
// scrambled visitor addresses. Only what the credit has paid so far stays.
async function today(store, now) {
  if ((await store.get("day")) === day(now)) return;
  const credit = await store.get("credit");
  // Started together and not one after another, so that Cloudflare keeps all of it or none.
  await Promise.all([store.deleteAll(), store.put("day", day(now)), ...(credit ? [store.put("credit", credit)] : [])]);
}

// What the free allowance and the credit have each paid today. "credit" itself is what the credit has
// paid in all.
const PAID = { free: "spent", credit: "spent:credit" };
const paidBy = async (store, payer) => ({ words: 0, think: 0, write: 0, live: 0, chat: 0, ...(await store.get(PAID[payer])) });
const total = ({ words, think, write }) => words + think + write;

// Whether this much more of this kind of work fits into what one payer can pay today, `size` neurons.
function fits(spent, size, kind, neurons) {
  const within = (sum, cap) => sum + neurons <= (cap * size) / DAY_CAP;
  return within(total(spent), DAY_CAP)
    && (PARTS[kind].includes("words") || within(spent.think + spent.write, THINK_CAP))
    && (kind !== "words-live" || within(spent.live, LIVE_CAP))
    && (kind !== "chat" || within(spent.chat, CHAT_CAP));
}

// Charges `neurons` of work of this kind to this visitor and answers who pays: "free", the free
// allowance, or "credit". Answers false, and charges nothing, when neither can, or when it would pass
// what one visitor may use. `refused` says that Cloudflare has just refused the free allowance for this
// work. The credit then pays for the next hour, if it can, before the free allowance is tried again.
export async function spend(store, now, kind, neurons, visitor, refused = false) {
  if (!PARTS[kind] || !(neurons > 0) || !Number.isFinite(neurons)) return false;
  await today(store, now);
  const spent = { free: await paidBy(store, "free"), credit: await paidBy(store, "credit") };
  const inAll = (await store.get("credit")) ?? 0;
  // The credit's part of this day, or what was left of the credit this morning.
  const size = Math.max(0, Math.min(CREDIT_DAY_CAP, CREDIT_CAP - (inAll - total(spent.credit))));
  const free = !refused && fits(spent.free, DAY_CAP, kind, neurons);
  const credit = fits(spent.credit, size, kind, neurons) && (!free || now - spent.free.refused < HOUR);
  if (!free && !credit) return false;
  const own = ownOf(kind, visitor);
  for (const one of own) {
    one.sum = ((await store.get(one.at)) ?? 0) + neurons;
    if (one.sum > one.cap) return false;
  }
  const payer = credit ? "credit" : "free";
  for (const part of PARTS[kind]) spent[payer][part] += neurons;
  await store.put(PAID[payer], spent[payer]);
  if (credit) await store.put("credit", inAll + neurons);
  if (refused) await store.put(PAID.free, { ...spent.free, refused: now });
  for (const { at, sum } of own) await store.put(at, sum);
  return payer;
}

// After a call, replaces what was charged to `payer` with what the work really cost. A call that
// failed cost nothing, so its `actual` is 0.
export async function correct(store, now, kind, estimate, actual, visitor, payer = "free") {
  if (!PARTS[kind] || !Number.isFinite(estimate) || !Number.isFinite(actual) || actual < 0) return;
  await today(store, now);
  const put = (sum) => Math.max(0, sum + actual - estimate);
  const spent = await paidBy(store, payer);
  for (const part of PARTS[kind]) spent[part] = put(spent[part]);
  await store.put(PAID[payer], spent);
  if (payer === "credit") await store.put("credit", put((await store.get("credit")) ?? 0));
  for (const { at } of ownOf(kind, visitor)) await store.put(at, put((await store.get(at)) ?? 0));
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

// Whether this visitor can still search the web today for this much money.
export async function webLeft(store, now, amount, visitor) {
  if (!(amount > 0) || !Number.isFinite(amount)) return false;
  await today(store, now);
  const fits = async (at, cap) => ((await store.get(at)) ?? 0) + amount <= cap;
  return (await fits("web", WEB_CAP)) && fits(`web:${visitor}`, WEB_VISITOR_CAP);
}

// Charges money for a search of the web. Answers false, and charges nothing, when it no longer fits.
export async function spendWeb(store, now, amount, visitor) {
  if (!(await webLeft(store, now, amount, visitor))) return false;
  for (const at of ["web", `web:${visitor}`]) await store.put(at, ((await store.get(at)) ?? 0) + amount);
  return true;
}

export async function wrongCode(store, now, visitor) {
  await today(store, now);
  await store.put(`guesses:${visitor}`, ((await store.get(`guesses:${visitor}`)) ?? 0) + 1);
}

export async function locked(store, now, visitor) {
  await today(store, now);
  return ((await store.get(`guesses:${visitor}`)) ?? 0) >= GUESSES;
}

// How much of the day is used, for the people who run Hemi, and how much of that and of all days the
// credit paid. No visitor is named.
export async function used(store, now) {
  await today(store, now);
  const [free, credit] = [await paidBy(store, "free"), await paidBy(store, "credit")];
  const both = (part) => free[part] + credit[part];
  return {
    day: day(now), words: both("words"), think: both("think"), write: both("write"), credit: total(credit),
    creditInAll: (await store.get("credit")) ?? 0, cap: DAY_CAP, money: (await store.get("money")) ?? 0, web: (await store.get("web")) ?? 0,
  };
}
