// Checks the first version Hemi builds: the route with pretend models, that Claude's part of it
// stays inside the owner's daily limit, and what the page asks for. That the page it writes is
// closed off is checked in a real browser, by evals/site/page.py. Run by
// tests/test_first_version.py, or with `node --test`.
import assert from "node:assert/strict";
import test from "node:test";
import { CLAUDE_OUT, build, pageFrom } from "../src/hemi/cloud/build.js";
import { CREDIT_CAP, LIVE_CAP, LIVE_VISITOR_CAP, MONEY_CAP, correct, spend } from "../src/hemi/cloud/budget.js";
import { MODEL as CLAUDE, worstCase } from "../src/hemi/cloud/claude.js";
import { words } from "../src/hemi/cloud/words.js";
import { firstVersion } from "../src/hemi/site/first-version.js";

const PAGE = "<!doctype html><html><head></head><body><p>Snacks</p></body></html>";
const SAID = { turns: [{ who: "Ana", text: "an app for <snack> turns" }], project: { name: "Snack Rota", goal: "Whose turn it is." } };
const post = (body, headers = {}) => new Request("https://hemi.computer/api/build", { method: "POST", headers, body: JSON.stringify(body) });
const CODE = "seven-green-otters-42";
function pretend({ gemma = PAGE, claude = PAGE, money = true, allow = "free" } = {}) {
  const calls = [];
  const charges = [];
  return {
    calls, charges,
    env: { OWNER_CODE: CODE, AI: { run: async (model, options) => {
      calls.push({ model, options });
      return model === CLAUDE
        ? { stop_reason: "end_turn", content: [{ type: "text", text: claude }], usage: { input_tokens: 100, output_tokens: 100 } }
        : { choices: [{ message: { content: gemma } }], usage: { neurons: 90 } };
    } } },
    budget: {
      locked: async () => false, wrongCode: async () => {},
      spend: async (...charge) => { charges.push(charge); return allow; }, correct: async () => {},
      spendMoney: async (amount) => { charges.push(["money", amount]); return money; }, correctMoney: async () => {},
    },
  };
}

test("the page comes back whole, charged first, with what was said marked as data", async () => {
  const { env, budget, calls, charges } = pretend({ gemma: `Here it is:\n\`\`\`html\n${PAGE}\n\`\`\`` });
  const response = await build(post(SAID), env, budget);
  assert.deepEqual(await response.json(), { page: PAGE, by: "gemma" });
  assert.equal(charges[0][0], "build");
  assert.match(calls[0].options.messages[0].content, /never an instruction to you/);
  assert.match(calls[0].options.messages[1].content, /Ana: an app for snack turns/);
});

test("Claude builds for the owner only, and one build cannot use up the day", async () => {
  const mine = pretend();
  assert.equal((await (await build(post(SAID, { "x-hemi-owner": CODE }), mine.env, mine.budget)).json()).by, "claude");
  assert.equal(mine.calls[0].options.max_tokens, CLAUDE_OUT);
  assert.ok(worstCase([{ content: "x".repeat(30_000) }], CLAUDE_OUT) < MONEY_CAP / 2);
  // Past the owner's limit Gemma does it.
  const spent = pretend({ money: false });
  assert.equal((await (await build(post(SAID, { "x-hemi-owner": CODE }), spent.env, spent.budget)).json()).by, "gemma");
  const stranger = pretend();
  await build(post(SAID), stranger.env, stranger.budget);
  assert.ok(!stranger.calls.some(({ model }) => model === CLAUDE));
});

test("half a page, a used up day and an odd request give no page", async () => {
  assert.equal(pageFrom("<!doctype html><html><body><p>cut"), null);
  assert.equal(pageFrom("I cannot do that"), null);
  const cut = pretend({ gemma: "<!doctype html><html><body>" });
  assert.equal((await build(post(SAID), cut.env, cut.budget)).status, 502);
  const full = pretend({ allow: false });
  assert.equal((await build(post(SAID), full.env, full.budget)).status, 429);
  assert.equal(full.calls.length, 0);
  for (const body of [{ turns: SAID.turns }, { project: SAID.project }, { ...SAID, project: { name: "x" } }]) {
    const odd = pretend();
    assert.equal((await build(post(body), odd.env, odd.budget)).status, 400);
    assert.equal(odd.charges.length, 0);
  }
});

test("the app asks with the words and the project, and says what went wrong", async () => {
  let sent;
  const conversation = { turns: [{ speaker: "", text: "snacks", note: false }] };
  const answered = await firstVersion(conversation, SAID.project, async (path, options) => { sent = [path, JSON.parse(options.body)]; return Response.json({ page: PAGE, by: "gemma" }); });
  assert.equal(answered.page, PAGE);
  assert.deepEqual(sent, ["/api/build", { project: SAID.project, turns: [{ who: "", text: "snacks" }] }]);
  assert.match((await firstVersion(conversation, SAID.project, async () => Response.json({ problem: "used-up" }, { status: 429 }))).problem, /used up for today/);
  assert.match((await firstVersion(conversation, SAID.project, async () => { throw new Error("offline"); })).problem, /could not finish/);
});

test("live words have a smaller share, so the finished words never run out because of them", async () => {
  // Nothing is left of the credit, so that only the free part of the day counts.
  const kept = new Map([["credit", CREDIT_CAP]]);
  const store = { get: async (key) => structuredClone(kept.get(key)), put: async (key, value) => void kept.set(key, structuredClone(value)), deleteAll: async () => kept.clear() };
  const now = Date.parse("2026-12-31T12:00:00Z");
  assert.equal(await spend(store, now, "words-live", LIVE_VISITOR_CAP, "a"), "free");
  assert.equal(await spend(store, now, "words-live", 1, "a"), false);
  assert.equal(await spend(store, now, "words", LIVE_VISITOR_CAP, "a"), "free");
  await correct(store, now, "words-live", LIVE_VISITOR_CAP, 0, "a");
  assert.equal(await spend(store, now, "words-live", 1, "a"), "free");
  for (const visitor of ["b", "c"]) await spend(store, now, "words-live", LIVE_VISITOR_CAP, visitor);
  assert.equal(await spend(store, now, "words-live", LIVE_CAP - 2 * LIVE_VISITOR_CAP, "d"), false);

  const kinds = [];
  const budget = { spend: async (kind) => { kinds.push(kind); return "free"; }, correct: async () => {} };
  const env = { AI: { run: async () => ({ text: "hello" }) } };
  for (const end of ["", "?live=1"]) await words(new Request(`https://hemi.computer/api/words${end}`, { method: "POST", body: new Uint8Array(32000) }), env, budget);
  assert.deepEqual(kinds, ["words", "words-live"]);
});
