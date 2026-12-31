// Checks that Claude, which costs the owner money, answers only the owner and only up to the
// day's limit. Run by tests/test_owner_claude.py, or with `node --test`. The models are pretend ones.
import assert from "node:assert/strict";
import test from "node:test";
import * as counts from "../src/hemi/cloud/budget.js";
import { GATEWAY, MAX_OUT, MODEL, checkOwner, worstCase } from "../src/hemi/cloud/claude.js";
import { MODEL as GEMMA } from "../src/hemi/cloud/gemma.js";
import { prompt } from "../src/hemi/cloud/prompt.js";
import { sum } from "../src/hemi/cloud/sum.js";
import { forgetCode, ownerHeaders, useCode, usesClaude } from "../src/hemi/site/claude.js";

const CODE = "seven-green-otters-42";
const NOON = Date.parse("2026-12-31T12:00:00Z");
const NEXT_DAY = NOON + 86_400_000;
const NOTES = JSON.stringify({ title: "Hall", summary: "You will call the hall.", points: [], steps: [{ text: "Call the hall", who: "Ana" }], project: null });

function setting({ code = CODE, claude = {}, store = new Map() } = {}) {
  const box = { get: async (key) => structuredClone(store.get(key)), put: async (key, value) => void store.set(key, structuredClone(value)), deleteAll: async () => store.clear() };
  const asked = [];
  const env = { OWNER_CODE: code, AI: { run: async (model, input, options) => {
    asked.push({ model, input, options });
    if (model !== MODEL) return { choices: [{ message: { content: NOTES } }], usage: { neurons: 9 } };
    if (claude.fail) throw new Error("AiGatewayError: 2045: Spend limit exceeded");
    return { stop_reason: "end_turn", content: [{ type: "thinking", thinking: "" }, { type: "text", text: NOTES }], usage: { input_tokens: 1000, output_tokens: 500 }, ...claude };
  } } };
  const budget = {
    spend: (kind, amount) => counts.spend(box, NOON, kind, amount, "v"),
    correct: (kind, estimate, actual) => counts.correct(box, NOON, kind, estimate, actual, "v"),
    spendMoney: (amount) => counts.spendMoney(box, NOON, amount),
    correctMoney: (estimate, actual) => counts.correctMoney(box, NOON, estimate, actual),
    wrongCode: () => counts.wrongCode(box, NOON, "v"),
    locked: () => counts.locked(box, NOON, "v"),
  };
  return { env, budget, asked, store, box, models: () => asked.map(({ model }) => model) };
}
const said = (code) => new Request("https://hemi.computer/api/sum", {
  method: "POST", headers: code ? { "x-hemi-owner": code } : {}, body: JSON.stringify({ turns: [{ who: "Ana", text: "I will call the hall" }] }),
});

test("the owner gets Claude, unlogged, and the day is charged what it really cost", async () => {
  const { env, budget, asked, store } = setting();
  const answer = await (await sum(said(CODE), env, budget)).json();
  assert.equal(answer.by, "claude");
  assert.deepEqual(answer.notes.steps, [{ text: "Call the hall", by: "Ana" }]);
  const [{ model, input, options }] = asked;
  assert.equal(model, MODEL);
  assert.equal(input.max_tokens, MAX_OUT);
  assert.ok(input.system && input.messages.every(({ role }) => role === "user"));
  assert.deepEqual(options, { gateway: { id: GATEWAY, collectLog: false, skipCache: true } });
  assert.equal(store.get("money"), 1000 * 4 + 500 * 20);
  assert.equal((await (await prompt(said(CODE), env, budget)).json()).by, "claude");
});

test("everyone else gets Gemma and spends none of the owner's money", async () => {
  for (const [sent, code] of [[undefined, CODE], ["seven-green-otters-43", CODE], ["", undefined], ["short", "short"], ["undefined", undefined]]) {
    const { env, budget, models, store } = setting({ code });
    assert.equal((await (await sum(said(sent), env, budget)).json()).by, "gemma");
    assert.deepEqual(models(), [GEMMA]);
    assert.equal(store.get("money"), undefined);
  }
});

test("ten wrong codes lock that visitor out for the day, even with the right one", async () => {
  const { env, budget, models } = setting();
  for (let i = 0; i < counts.GUESSES; i += 1) assert.equal((await checkOwner(said("not-the-right-code"), env, budget)).status, 403);
  const locked = await checkOwner(said(CODE), env, budget);
  assert.equal((await locked.json()).problem, "locked");
  assert.equal((await (await sum(said(CODE), env, budget)).json()).by, "gemma");
  assert.deepEqual(models(), [GEMMA]);
});

test("Claude stops at the day's limit, and Gemma goes on", async () => {
  const { env, budget, box, models } = setting();
  await counts.spendMoney(box, NOON, counts.MONEY_CAP - 1);
  assert.equal((await (await sum(said(CODE), env, budget)).json()).by, "gemma");
  assert.deepEqual(models(), [GEMMA]);
  assert.equal(await counts.spendMoney(box, NEXT_DAY, 1000), true);
  for (const amount of [0, -1, Number.NaN, Infinity, counts.MONEY_CAP]) assert.equal(await counts.spendMoney(box, NEXT_DAY, amount), false);
  assert.ok(worstCase([{ content: "x".repeat(120_000) }]) < counts.MONEY_CAP / 2);
});

test("when Claude fails, refuses or is cut short, Gemma writes it", async () => {
  for (const claude of [{ fail: true }, { stop_reason: "refusal", content: [] }, { stop_reason: "max_tokens" }, { content: [{ type: "text", text: "no" }] }]) {
    const { env, budget, models } = setting({ claude });
    assert.equal((await (await sum(said(CODE), env, budget)).json()).by, "gemma");
    assert.deepEqual(models(), [MODEL, GEMMA]);
  }
});

test("the page keeps a code only when the server says it is right", async () => {
  const server = (status, body) => async (_, { headers }) => (assert.equal(headers["x-hemi-owner"], CODE), Response.json(body, { status }));
  assert.match(await useCode(CODE, server(403, { problem: "wrong-code" })), /not the code/);
  assert.equal(usesClaude(), false);
  assert.match(await useCode("två ord", () => assert.fail("sent")), /without spaces/);
  assert.equal(await useCode(` ${CODE} `, server(200, { owner: true })), "");
  assert.deepEqual(ownerHeaders(), { "x-hemi-owner": CODE });
  forgetCode();
  assert.deepEqual(ownerHeaders(), {});
});
