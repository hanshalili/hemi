// Checks the promises of Hemi's server: the day's hard stop, and what the words route does
// with sound. Run by tests/test_cloud_words.py, or with `node --test`. No Cloudflare is needed:
// the store and the model are pretend ones.
import assert from "node:assert/strict";
import test from "node:test";
import { CREDIT_CAP, DAY_CAP, LIVE_VISITOR_CAP, THINK_CAP, VISITOR_CAP, WRITE_VISITOR_CAP, correct, spend, used } from "../src/hemi/cloud/budget.js";
import { fromHemi, visitorOf } from "../src/hemi/cloud/visitors.js";
import { prompt } from "../src/hemi/cloud/prompt.js";
import { sum } from "../src/hemi/cloud/sum.js";
import { MAX_SECONDS, NEURONS_PER_MINUTE, RATE, wav, words } from "../src/hemi/cloud/words.js";

// Nothing is left of the credit here, so that only the free part of the day counts. credit.test.mjs checks the rest.
function store() {
  const kept = new Map([["credit", CREDIT_CAP]]);
  return { kept, get: async (key) => structuredClone(kept.get(key)), put: async (key, value) => void kept.set(key, structuredClone(value)), deleteAll: async () => kept.clear() };
}
const NOON = Date.parse("2026-12-30T12:00:00Z");
const NEXT_DAY = Date.parse("2026-12-31T00:00:01Z");

test("the day's cap stops everyone, whoever asks", async () => {
  const counts = store();
  for (let visitor = 0; visitor < 3; visitor += 1) assert.equal(await spend(counts, NOON, "words", VISITOR_CAP, `v${visitor}`), "free");
  assert.equal(await spend(counts, NOON, "words", 1, "someone-new"), false);
  assert.equal((await used(counts, NOON)).words, DAY_CAP);
});

test("one visitor cannot use the whole day", async () => {
  const counts = store();
  assert.equal(await spend(counts, NOON, "words", VISITOR_CAP, "a"), "free");
  assert.equal(await spend(counts, NOON, "words", 1, "a"), false);
  assert.equal(await spend(counts, NOON, "words", 1, "b"), "free");
});

test("an hour of talk is written down and summed up, whatever its live words used", async () => {
  const counts = store();
  assert.equal(await spend(counts, NOON, "words-live", LIVE_VISITOR_CAP, "a"), "free");
  assert.equal(await spend(counts, NOON, "words", 60 * NEURONS_PER_MINUTE, "a"), "free");
  // What the summary, the prompt and the first version of a very long talk may cost at most.
  for (const [kind, neurons] of [["sum", 270], ["prompt", 270], ["build", 440]]) assert.equal(await spend(counts, NOON, kind, neurons, "a"), "free", kind);
});

test("one visitor cannot use up everyone's writing either", async () => {
  const counts = store();
  assert.equal(await spend(counts, NOON, "sum", WRITE_VISITOR_CAP, "a"), "free");
  assert.equal(await spend(counts, NOON, "build", 1, "a"), false);
  assert.equal(await spend(counts, NOON, "sum", 1, "b"), "free");
  assert.equal(await spend(counts, NOON, "words", 1, "a"), "free");
  assert.ok(VISITOR_CAP + LIVE_VISITOR_CAP + WRITE_VISITOR_CAP < DAY_CAP);
});

test("thinking cannot starve the transcript", async () => {
  const counts = store();
  for (let visitor = 0; visitor < THINK_CAP / WRITE_VISITOR_CAP; visitor += 1) assert.equal(await spend(counts, NOON, "think-plan", WRITE_VISITOR_CAP, `v${visitor}`), "free");
  assert.equal(await spend(counts, NOON, "think-live", 1, "b"), false);
  assert.equal(await spend(counts, NOON, "words", 100, "b"), "free");
});

test("a refused charge charges nothing, and odd amounts are refused", async () => {
  const counts = store();
  for (const amount of [0, -5, Number.NaN, Number.POSITIVE_INFINITY]) assert.equal(await spend(counts, NOON, "words", amount, "a"), false);
  assert.equal(await spend(counts, NOON, "something-else", 1, "a"), false);
  assert.equal(await spend(counts, NOON, "words", DAY_CAP + 1, "a"), false);
  assert.deepEqual(await used(counts, NOON), { day: "2026-12-30", words: 0, think: 0, write: 0, credit: 0, creditInAll: CREDIT_CAP, cap: DAY_CAP, money: 0, web: 0 });
});

test("a correction replaces the estimate with the real cost", async () => {
  const counts = store();
  await spend(counts, NOON, "think-live", 50, "a");
  await correct(counts, NOON, "think-live", 50, 20, "a");
  assert.equal((await used(counts, NOON)).think, 20);
  await correct(counts, NOON, "think-live", 500, 0, "a");
  assert.equal((await used(counts, NOON)).think, 0);
  assert.equal(counts.kept.get("written:a"), 0);
});

test("a new day starts from nothing and forgets the visitors", async () => {
  const counts = store();
  await spend(counts, NOON, "words", VISITOR_CAP, "a");
  assert.equal(await spend(counts, NEXT_DAY, "words", 10, "a"), "free");
  assert.equal((await used(counts, NEXT_DAY)).words, 10);
  assert.deepEqual([...counts.kept.keys()].sort(), ["credit", "day", "spent", "visitor:a"]);
});

test("only Hemi's own pages may ask", () => {
  const from = (origin) => new Request("https://hemi.computer/api/words", { method: "POST", headers: origin ? { origin } : {} });
  assert.equal(fromHemi(from("https://hemi.computer")), true);
  assert.equal(fromHemi(from("https://hemi.computer.example.com")), false);
  assert.equal(fromHemi(from(null)), false);
});

test("a visitor's address is scrambled, and differently each day", async () => {
  const request = new Request("https://hemi.computer/api/words", { headers: { "cf-connecting-ip": "203.0.113.7" } });
  const today = await visitorOf(request, NOON);
  assert.equal(today, await visitorOf(request, NOON + 1000));
  assert.notEqual(today, await visitorOf(request, NEXT_DAY));
  assert.ok(!today.includes("203"));
});

// A pretend model and budget that remember what they were asked.
function setting({ allow = "free", fail = false } = {}) {
  const asked = { spent: [], corrected: [], model: [] };
  const budget = {
    spend: async (kind, neurons) => { asked.spent.push([kind, neurons]); return allow; },
    correct: async (...all) => void asked.corrected.push(all),
  };
  const env = { AI: { run: async (model, input) => { asked.model.push([model, input]); if (fail) throw new Error("out of capacity"); return { text: "  hello there " }; } } };
  return { asked, budget, env };
}
const sound = (seconds) => new Request("https://hemi.computer/api/words", { method: "POST", body: new Uint8Array(seconds * RATE * 2) });

test("sound becomes words, and is charged by its length first", async () => {
  const { asked, budget, env } = setting();
  const response = await words(sound(6), env, budget);
  assert.deepEqual(await response.json(), { text: "hello there" });
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(asked.spent[0][0], "words");
  assert.ok(Math.abs(asked.spent[0][1] - NEURONS_PER_MINUTE / 10) < 1e-9);
  const [model, input] = asked.model[0];
  assert.equal(model, "@cf/openai/whisper-large-v3-turbo");
  assert.equal(input.language, "en");
  assert.equal(atob(input.audio).length, 44 + 6 * RATE * 2);
});

test("when the day is used up the model is never called", async () => {
  const { asked, budget, env } = setting({ allow: false });
  const response = await words(sound(3), env, budget);
  assert.equal(response.status, 429);
  assert.equal((await response.json()).problem, "used-up");
  assert.equal(asked.model.length, 0);
});

test("a call that fails is given back", async () => {
  const { asked, budget, env } = setting({ fail: true });
  const response = await words(sound(3), env, budget);
  assert.equal(response.status, 502);
  assert.equal(asked.corrected[0][2], 0);
});

test("when Cloudflare itself says the free allowance is gone, the page is told so", async () => {
  const { asked, budget, env } = setting();
  env.AI.run = async () => { throw new Error("AiError: 4006: you have used up your daily free allocation of 10,000 neurons"); };
  const response = await words(sound(3), env, budget);
  assert.equal(response.status, 429);
  assert.equal((await response.json()).problem, "used-up");
  assert.equal(asked.corrected[0][2], 0);
  const said = () => new Request("https://hemi.computer/api/x", { method: "POST", body: JSON.stringify({ turns: [{ who: "", text: "call the hall" }] }) });
  assert.equal((await sum(said(), env, budget)).status, 429);
  assert.equal((await prompt(said(), env, budget)).status, 429);
});

test("what is not a short piece of sound is refused before anything is charged", async () => {
  const { asked, budget, env } = setting();
  assert.equal((await words(sound(MAX_SECONDS + 1), env, budget)).status, 413);
  assert.equal((await words(sound(0), env, budget)).status, 400);
  assert.equal((await words(new Request("https://hemi.computer/api/words"), env, budget)).status, 405);
  assert.equal((await words(new Request("https://hemi.computer/api/words?language=english", { method: "POST", body: new Uint8Array(RATE * 2) }), env, budget)).status, 400);
  assert.equal(asked.spent.length, 0);
});

test("the sound file's label says what the sound is", () => {
  const file = wav(new Uint8Array(RATE * 2));
  const view = new DataView(file.buffer);
  assert.equal(String.fromCharCode(...file.subarray(0, 4)), "RIFF");
  assert.equal(view.getUint32(24, true), RATE);
  assert.equal(view.getUint32(40, true), RATE * 2);
});
