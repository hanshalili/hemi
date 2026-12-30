// Checks the browser's voice tracker with a pretend voice model, as tests/test_identity.py does
// for the Python one. Run by tests/test_site_voices.py, or with `node --test`.
import assert from "node:assert/strict";
import test from "node:test";
import { RATE, features, unit } from "../src/hemi/site/voice-model.js";
import { VoiceTracker } from "../src/hemi/site/voice-tracker.js";

const [MAYA, SAM, STRANGER] = [0, 1, 2];

// A voice is a steady level, and each level has its own direction.
async function pitchIsVoice(samples) {
  const vector = new Float32Array(8);
  for (const sample of samples) vector[Math.round(sample * 10)] += 1;
  return unit(vector);
}
const voice = (who, seconds) => new Float32Array(seconds * RATE).fill((who + 1) / 10);
const join = (...parts) => {
  const all = new Float32Array(parts.reduce((length, part) => length + part.length, 0));
  let at = 0;
  for (const part of parts) { all.set(part, at); at += part.length; }
  return all;
};
const print = async (person, who) => ({ person, vector: await pitchIsVoice(voice(who, 1)) });
const hemi = async () => new VoiceTracker(pitchIsVoice, [await print("maya", MAYA), await print("sam", SAM)]);
const settled = (tracker, turns) => turns.map((turn) => tracker.people().get(turn.label));

test("known voice gets its name", async () => {
  const tracker = await hemi();
  assert.deepEqual(settled(tracker, await tracker.turns(voice(SAM, 6))), ["sam"]);
});

test("stranger is never named", async () => {
  const tracker = await hemi();
  const turns = await tracker.turns(voice(STRANGER, 10));
  assert.deepEqual(turns.map((turn) => turn.person), [null]);
  assert.deepEqual(settled(tracker, turns), [null]);
});

test("segment is split where the speaker changes", async () => {
  const tracker = await hemi();
  const turns = await tracker.turns(join(voice(MAYA, 6), voice(SAM, 6), voice(STRANGER, 6)));
  assert.deepEqual(settled(tracker, turns), ["maya", "sam", null]);
  assert.ok(Math.abs(turns[1].start / RATE - 6) <= 0.5 && Math.abs(turns[2].start / RATE - 12) <= 0.5);
  assert.equal(turns[0].start, 0);
  assert.equal(turns.at(-1).end, 18 * RATE);
});

test("a few words are named once the voice is known", async () => {
  const tracker = new VoiceTracker(pitchIsVoice, [await print("maya", MAYA)]);
  const early = await tracker.turns(voice(MAYA, 1.5));
  assert.deepEqual(early.map((turn) => turn.person), [null]);
  await tracker.turns(voice(MAYA, 8));
  assert.deepEqual(settled(tracker, early), ["maya"]);
});

test("nobody is named when nobody is enrolled", async () => {
  const tracker = new VoiceTracker(pitchIsVoice, []);
  assert.deepEqual(settled(tracker, await tracker.turns(voice(MAYA, 6))), [null]);
});

test("an unknown voice is told apart once enough of it is heard, and never before", async () => {
  const tracker = await hemi();
  const [short] = await tracker.turns(voice(STRANGER, 2));
  assert.equal(tracker.toldApart(short.voice), false);
  const [long] = await tracker.turns(voice(STRANGER, 8));
  assert.equal(tracker.toldApart(long.voice), true);
  const settled = tracker.settle();
  assert.equal(settled.get(long.label).person, null);
  assert.notEqual(settled.get(long.label).voice, null);
  assert.equal(settled.get(short.label).voice, settled.get(long.label).voice);
});

test("sound becomes one row of 80 numbers for each hundredth of a second", () => {
  const tone = Float32Array.from({ length: RATE }, (_, i) => 0.1 * Math.sin((2 * Math.PI * 440 * i) / RATE));
  const { table, frames } = features(tone);
  assert.equal(frames, 100);
  assert.equal(table.length, 100 * 80);
  assert.ok(table.every(Number.isFinite));
});
