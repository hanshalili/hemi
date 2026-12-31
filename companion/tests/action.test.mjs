// The link an iPhone's Action button opens: only one made in this browser starts Hemi by itself.
import assert from "node:assert/strict";
import { test } from "node:test";
import { actionLink, isIPhone, isOwnLink } from "../src/hemi/site/action.js";

const browser = () => {
  const kept = new Map();
  return { getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => void kept.set(key, value) };
};
const codeIn = (link) => new URL(link).searchParams.get("listen");

test("the link opens the app, and stays the same", () => {
  const storage = browser();
  const link = actionLink("https://hemi.example/app", storage);
  assert.match(link, /^https:\/\/hemi\.example\/app\?listen=[\w-]{13}$/);
  assert.equal(actionLink("https://hemi.example/app#voices", storage), link);
  assert.equal(isOwnLink(codeIn(link), storage), true);
});

test("a link from somebody else does not start the microphone", () => {
  const storage = browser();
  for (const code of ["", null, "null", "yes"]) assert.equal(isOwnLink(code, storage), false);
  const theirs = codeIn(actionLink("https://hemi.example/app", browser()));
  actionLink("https://hemi.example/app", storage);
  assert.equal(isOwnLink(theirs, storage), false);
  assert.equal(isOwnLink("x", { getItem() { throw new Error("blocked"); } }), false);
});

test("the setup is offered on iPhones only", () => {
  assert.equal(isIPhone("Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X)"), true);
  assert.equal(isIPhone("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)"), false);
});
