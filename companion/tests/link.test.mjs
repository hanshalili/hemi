// The link that opens an AI with the prompt already in its box. Run with `node --test`.

import assert from "node:assert/strict";
import { test } from "node:test";

import { linkWith, PARTNERS } from "../src/hemi/site/choices.js";

const named = (id) => PARTNERS.find((one) => one.id === id);

test("Claude and Claude Code open with the whole prompt, whatever is in it", () => {
  const prompt = "Plan the trip & ask Noor?\n#1 50% off, café 🚲";
  const claude = new URL(linkWith(named("claude"), prompt).href);
  assert.equal(claude.origin + claude.pathname, "https://claude.ai/new");
  assert.deepEqual([...claude.searchParams], [["q", prompt]]);
  const code = new URL(linkWith(named("claude-code"), prompt).href);
  assert.equal(code.origin + code.pathname, "https://claude.ai/code");
  assert.deepEqual([...code.searchParams], [["prompt", prompt]]);
});

test("a prompt too long for a link is left out whole, and so is an empty one", () => {
  const plain = { href: "https://claude.ai/new", filled: false };
  assert.deepEqual(linkWith(named("claude"), "word ".repeat(3000)), plain);
  assert.deepEqual(linkWith(named("claude"), " "), plain);
});

test("the others open empty, for pasting", () => {
  for (const id of ["chatgpt", "codex", "gemini", "grok"]) {
    assert.deepEqual(linkWith(named(id), "Hello"), { href: named(id).href, filled: false });
  }
});

test("half an emoji does not break the link", () => {
  assert.equal(linkWith(named("claude"), "cut \ud83d").filled, true);
});
