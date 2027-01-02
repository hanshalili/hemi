// The link that opens an AI with the prompt already in its box. Run with `node --test`.

import assert from "node:assert/strict";
import { test } from "node:test";

import { linkWith, openedWith, PARTNERS, partnersFor, readChoices } from "../src/hemi/site/choices.js";

const named = (id) => PARTNERS.find((one) => one.id === id);

test("Claude, Claude Code and ChatGPT open with the whole prompt, whatever is in it", () => {
  const prompt = "Plan the trip & ask Noor?\n#1 50% off, café 🚲";
  const claude = new URL(linkWith(named("claude"), prompt).href);
  assert.equal(claude.origin + claude.pathname, "https://claude.ai/new");
  assert.deepEqual([...claude.searchParams], [["q", prompt]]);
  const code = new URL(linkWith(named("claude-code"), prompt).href);
  assert.equal(code.origin + code.pathname, "https://claude.ai/code");
  assert.deepEqual([...code.searchParams], [["prompt", prompt]]);
  // Not `q`: that one was reported to send by itself.
  const chatgpt = new URL(linkWith(named("chatgpt"), prompt).href);
  assert.equal(chatgpt.origin + chatgpt.pathname, "https://chatgpt.com/");
  assert.deepEqual([...chatgpt.searchParams], [["prompt", prompt]]);
});

test("a prompt too long for a link is left out whole, and so is an empty one", () => {
  const plain = { href: "https://claude.ai/new", filled: false };
  assert.deepEqual(linkWith(named("claude"), "word ".repeat(3000)), plain);
  assert.deepEqual(linkWith(named("claude"), " "), plain);
});

test("the others open empty, for pasting", () => {
  for (const id of ["codex", "gemini", "grok"]) {
    assert.deepEqual(linkWith(named(id), "Hello"), { href: named(id).href, filled: false });
  }
});

test("Claude and ChatGPT are always offered, and another chosen AI beside them", () => {
  const ids = (chosen, used = "claude") => partnersFor(chosen, used).map((one) => one.id);
  assert.deepEqual(ids("claude"), ["claude", "chatgpt"]);
  assert.deepEqual(ids("claude-code"), ["claude", "chatgpt", "claude-code"]);
  assert.deepEqual(ids("grok"), ["claude", "chatgpt", "grok"]);
});

test("the AI used last comes first, and a new choice counts as used", () => {
  const ids = (...which) => partnersFor(...which).map((one) => one.id);
  assert.deepEqual(ids("claude", "chatgpt"), ["chatgpt", "claude"]);
  assert.deepEqual(ids("grok"), ["grok", "claude", "chatgpt"]);
  const kept = (value) => readChoices({ getItem: () => JSON.stringify(value) }).used;
  assert.equal(kept({}), "claude");
  assert.equal(kept({ partner: "gemini" }), "gemini");
  assert.equal(kept({ partner: "gemini", used: "chatgpt" }), "chatgpt");
  assert.equal(kept({ used: "nobody" }), "claude");
});

test("the words afterwards say what to do when the box is not right", () => {
  assert.match(openedWith(named("chatgpt"), true), /older prompt, clear it and paste/);
  assert.match(openedWith(named("claude"), true), /empty, paste/);
  assert.equal(openedWith(named("chatgpt"), false), "The prompt is copied. Paste it into ChatGPT.");
});

test("half an emoji does not break the link", () => {
  assert.equal(linkWith(named("claude"), "cut \ud83d").filled, true);
});

test("the calendar and the mail used last are remembered, and nothing else that stands there", () => {
  const kept = (value) => { const { calendar, mail } = readChoices({ getItem: () => JSON.stringify(value) }); return [calendar, mail]; };
  assert.deepEqual(kept({}), ["", ""]);
  assert.deepEqual(kept({ calendar: "google", mail: "gmail" }), ["google", "gmail"]);
  assert.deepEqual(kept({ calendar: "file", mail: "mail" }), ["file", "mail"]);
  assert.deepEqual(kept({ calendar: "<b>", mail: 7 }), ["", ""]);
});

test("Hemi remembers that it said where sessions are saved, and nothing else gets in", () => {
  const read = (value) => readChoices({ getItem: () => value });
  assert.equal(read("{}").hinted, false);
  assert.equal(read('{"hinted":true}').hinted, true);
  assert.equal(read('{"hinted":"yes","words":"what someone said"}').hinted, false);
  assert.equal("words" in read('{"words":"what someone said"}'), false);
});
