// Checks that credit pays for Hemi's AI only after the free allowance, and never more than its
// limits. Run by tests/test_credit.py, or with `node --test`. The store and the models are pretend ones.
import assert from "node:assert/strict";
import test from "node:test";
import {
  CHAT_CAP, CHAT_VISITOR_CAP, CREDIT_CAP, CREDIT_DAY_CAP, DAY_CAP, LIVE_CAP, LIVE_VISITOR_CAP, THINK_CAP, VISITOR_CAP, WRITE_VISITOR_CAP, correct, spend, used,
} from "../src/hemi/cloud/budget.js";
import { CREDIT } from "../src/hemi/cloud/pay.js";
import { sum } from "../src/hemi/cloud/sum.js";
import { RATE, words } from "../src/hemi/cloud/words.js";

const DAY = 86_400_000;
const NOON = Date.parse("2027-01-04T12:00:00Z");
// Cloudflare's price. https://developers.cloudflare.com/workers-ai/platform/pricing/
const DOLLARS = 0.011 / 1000;

function store(start = {}) {
  const kept = new Map(Object.entries(start));
  return { kept, get: async (key) => structuredClone(kept.get(key)), put: async (key, value) => void kept.set(key, structuredClone(value)), deleteAll: async () => kept.clear() };
}

// Lets one visitor after another use all they may, and answers how much each payer paid.
async function crowd(counts, now, kind = "words", each = VISITOR_CAP) {
  const sums = { free: 0, credit: 0 };
  for (let piece = 0; ; piece += 1) {
    const payer = await spend(counts, now, kind, 100, `v${Math.floor((piece * 100) / each)}`);
    if (!payer) return sums;
    sums[payer] += 100;
  }
}

test("the free allowance pays first, and credit only for what comes after it", async () => {
  assert.deepEqual(await crowd(store(), NOON), { free: DAY_CAP, credit: CREDIT_DAY_CAP });
});

test("credit costs under 28 cents a day and under 4 dollars in all", async () => {
  assert.ok(CREDIT_DAY_CAP * DOLLARS < 0.28);
  assert.ok(CREDIT_CAP * DOLLARS < 4);
});

test("what the credit paid is kept from day to day, and nothing passes its limit", async () => {
  const counts = store();
  let sum = 0;
  for (let day = 0; day < 20; day += 1) {
    const { free, credit } = await crowd(counts, NOON + day * DAY);
    assert.equal(free, DAY_CAP, `day ${day}`);
    sum += credit;
  }
  assert.equal(sum, CREDIT_CAP);
  assert.equal((await used(counts, NOON + 19 * DAY)).credit, 0);
  assert.equal((await used(counts, NOON + 19 * DAY)).creditInAll, CREDIT_CAP);
});

test("a new day forgets the visitors and keeps only what the credit paid", async () => {
  const counts = store();
  await crowd(counts, NOON);
  assert.equal(await spend(counts, NOON + DAY, "words", 10, "a"), "free");
  assert.deepEqual([...counts.kept.keys()].sort(), ["credit", "day", "spent", "visitor:a"]);
  assert.deepEqual(await used(counts, NOON + DAY), { day: "2027-01-05", words: 10, think: 0, write: 0, credit: 0, creditInAll: CREDIT_DAY_CAP, cap: DAY_CAP, money: 0, web: 0 });
});

test("the credit's day is shared out like the free one, which keeps its shares whether there is credit or not", async () => {
  const shares = [["sum", WRITE_VISITOR_CAP, THINK_CAP], ["words-live", LIVE_VISITOR_CAP, LIVE_CAP], ["chat", CHAT_VISITOR_CAP, CHAT_CAP]];
  for (const [kind, each, all] of shares) {
    const { free, credit } = await crowd(store(), NOON, kind, each);
    assert.equal(free, all, kind);
    assert.ok(Math.abs(credit / CREDIT_DAY_CAP - all / DAY_CAP) < 0.005, `${kind}: ${credit}`);
    assert.deepEqual(await crowd(store({ credit: CREDIT_CAP }), NOON, kind, each), { free: all, credit: 0 }, kind);
  }
  // However much is written, the sound keeps its part of both.
  const counts = store();
  const written = await crowd(counts, NOON, "sum", WRITE_VISITOR_CAP);
  assert.deepEqual(await crowd(counts, NOON), { free: DAY_CAP - written.free, credit: CREDIT_DAY_CAP - written.credit });
});

test("one visitor may use the same with credit as without it", async () => {
  for (const [kind, each] of [["words", VISITOR_CAP], ["words-live", LIVE_VISITOR_CAP], ["sum", WRITE_VISITOR_CAP], ["chat", CHAT_VISITOR_CAP]]) {
    const counts = store();
    assert.equal(await spend(counts, NOON, kind, each, "a"), "free", kind);
    assert.equal(await spend(counts, NOON, kind, 1, "a"), false, kind);
  }
});

test("a correction gives back to whoever paid", async () => {
  const counts = store();
  for (const visitor of ["a", "b", "c"]) assert.equal(await spend(counts, NOON, "words", VISITOR_CAP, visitor), "free");
  assert.equal(await spend(counts, NOON, "sum", 500, "a"), "credit");
  await correct(counts, NOON, "sum", 500, 40, "a", "credit");
  const { write, credit, creditInAll } = await used(counts, NOON);
  assert.deepEqual({ write, credit, creditInAll }, { write: 40, credit: 40, creditInAll: 40 });
  await correct(counts, NOON, "words", 1000, 0, "a", "free");
  assert.equal((await used(counts, NOON)).creditInAll, 40);
  assert.equal(await spend(counts, NOON, "words", 1000, "d"), "free");
  // A call that was charged before midnight and corrected after it.
  assert.equal(await spend(counts, NOON, "sum", 500, "a"), "credit");
  await correct(counts, NOON + DAY, "sum", 500, 10, "a", "credit");
  assert.equal((await used(counts, NOON + DAY)).creditInAll, 50);
});

test("once Cloudflare has refused the free allowance, the credit pays for an hour before it is tried again", async () => {
  const counts = store();
  const at = (minutes, refused) => spend(counts, NOON + minutes * 60_000, "words", 10, "a", refused);
  assert.equal(await at(0, true), "credit");
  assert.equal(await at(59), "credit");
  assert.equal(await at(60), "free");
  assert.equal(await at(61, true), "credit");
  assert.equal(await at(120), "credit");
  assert.equal(await at(121), "free");
  // With nothing left of the credit, the free allowance is tried each time.
  const empty = store({ credit: CREDIT_CAP });
  assert.equal(await spend(empty, NOON, "words", 10, "a", true), false);
  assert.equal(await spend(empty, NOON, "words", 10, "a"), "free");
});

// Hemi's server with the real counts and a pretend Cloudflare. `free` and `credit` are the errors it
// answers when that one pays, or nothing when the call works.
function server({ free = null, credit = null, start = {} } = {}) {
  const counts = store(start);
  const payers = [];
  const env = { AI: { run: async (model, input, options) => {
    const payer = options ? "credit" : "free";
    payers.push(payer);
    if (options) assert.deepEqual(options, CREDIT);
    const problem = payer === "credit" ? credit : free;
    if (problem) throw new Error(problem);
    if (input.audio) return { text: "hello there" };
    return { choices: [{ message: { content: JSON.stringify({ title: "Hall", summary: "Call the hall.", points: [], steps: [], project: null }) } }], usage: { neurons: 9 } };
  } } };
  const budget = {
    spend: (kind, neurons, refused) => spend(counts, NOON, kind, neurons, "v", refused),
    correct: (kind, estimate, actual, payer) => correct(counts, NOON, kind, estimate, actual, "v", payer),
  };
  const post = (path, body) => new Request(`https://hemi.computer/api/${path}`, { method: "POST", body });
  return {
    counts, payers, budget,
    hear: () => words(post("words", new Uint8Array(6 * RATE * 2)), env, budget),
    write: () => sum(post("sum", JSON.stringify({ turns: [{ who: "", text: "call the hall" }] })), env, budget),
    count: () => used(counts, NOON),
  };
}
const GONE = "AiError: 4006: you have used up your daily free allocation of 10,000 neurons";

test("what the credit pays goes through a gateway of its own that logs and keeps nothing", async () => {
  assert.deepEqual(CREDIT, { gateway: { id: "hemi-credit", collectLog: false, skipCache: true } });
  const { hear, write, payers, count } = server({ start: { day: "2027-01-04", spent: { words: DAY_CAP, think: 0, write: 0 } } });
  assert.deepEqual(await (await hear()).json(), { text: "hello there" });
  assert.equal((await (await write()).json()).notes.summary, "Call the hall.");
  assert.deepEqual(payers, ["credit", "credit"]);
  // 4.663 for six seconds of sound, and what the model said that the writing cost.
  assert.equal((await count()).creditInAll.toFixed(3), "13.663");
});

test("when Cloudflare ends the free allowance early, the same call is paid by the credit", async () => {
  const { hear, write, payers, count } = server({ free: GONE });
  assert.equal((await hear()).status, 200);
  assert.equal((await write()).status, 200);
  assert.deepEqual(payers, ["free", "credit", "credit"]);
  const { words: heard, write: written, credit, creditInAll } = await count();
  assert.deepEqual([heard + written, credit, creditInAll].map((sum) => sum.toFixed(3)), ["13.663", "13.663", "13.663"]);
});

test("sound that is sent a second time is not packed a second time, which takes most of a request's time limit", async (context) => {
  const pack = context.mock.method(globalThis, "btoa");
  const { hear, payers } = server({ free: GONE });
  assert.equal((await hear()).status, 200);
  assert.deepEqual(payers, ["free", "credit"]);
  assert.equal(pack.mock.callCount(), 1);
});

test("with no credit left either, the page is told that the day is used up, and nothing is charged", async () => {
  const { hear, write, payers, count } = server({ free: GONE, start: { credit: CREDIT_CAP } });
  for (const ask of [hear, write]) {
    const response = await ask();
    assert.equal(response.status, 429);
    assert.equal((await response.json()).problem, "used-up");
  }
  assert.deepEqual(payers, ["free", "free"]);
  const { words: heard, write: written, creditInAll } = await count();
  assert.deepEqual([heard, written, creditInAll], [0, 0, CREDIT_CAP]);
});

test("with the credit turned off, empty or stopped by Cloudflare the day reads as used up, and after a passing fault it does not", async () => {
  for (const [credit, status] of [
    // The gateway is gone, or set back to "Standard billing": the two ways to turn the credit off.
    ["AiGatewayError: 2001: Please configure AI Gateway in the Cloudflare dashboard", 429],
    [GONE, 429],
    ["AiGatewayError: 2052: Insufficient unified billing balance for this request.", 429],
    ["AiGatewayError: 2021: Insufficient balance; add money to your gateway or use BYOK", 429],
    ["AiGatewayError: 2045: Spend limit exceeded", 429],
    ["Spending limit exceeded", 429],
    ["AiGatewayError: 2018: Unified billing rate limit exceeded for this gateway.", 502],
    ["AiError: 3040: Capacity temporarily exceeded, please try again.", 502],
  ]) {
    const { hear, write, payers, count } = server({ free: GONE, credit });
    assert.equal((await hear()).status, status, credit);
    assert.equal((await write()).status, status, credit);
    assert.deepEqual(payers, ["free", "credit", "credit"], credit);
    const { words: heard, write: written, creditInAll } = await count();
    assert.deepEqual([heard, written, creditInAll], [0, 0, 0], credit);
  }
});
