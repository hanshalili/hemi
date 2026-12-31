// Checks where a finished recording is cut before a speech model hears it. Run by
// test_recording.py.
import assert from "node:assert/strict";
import { test } from "node:test";
import { gainFor, plan } from "../src/hemi/site/cutting.js";

const SECOND = 31.25;
// Makes a recording from [seconds, is it speech, how loud] stretches.
function talk(...stretches) {
  const loud = [];
  const spoken = [];
  for (const [seconds, speech, level] of stretches) {
    for (let i = 0; i < Math.round(seconds * SECOND); i += 1) {
      loud.push(level ?? (speech ? 0.2 : 0.001));
      spoken.push(speech);
    }
  }
  return { loud, spoken, most: 24 };
}
const long = (piece) => piece.parts.reduce((sum, [start, end]) => sum + end - start, 0) / SECOND;

test("a recording with nobody speaking has nothing to write down", () => {
  assert.deepEqual(plan(talk([60, false])), []);
  assert.deepEqual(plan(talk([5, false], [0.1, true], [5, false])), []);
});

test("every moment of speech is in exactly one piece, and no piece is too long", () => {
  const recording = talk([3, false], [70, true], [1, false], [9, true], [40, false], [6, true], [2, false]);
  const pieces = plan(recording);
  const times = new Array(recording.loud.length).fill(0);
  for (const { parts } of pieces) for (const [start, end] of parts) for (let i = start; i < end; i += 1) times[i] += 1;
  recording.spoken.forEach((yes, i) => { if (yes) assert.equal(times[i], 1); });
  assert.ok(times.every((count) => count <= 1));
  for (const piece of pieces) assert.ok(long(piece) <= 24.1, `${long(piece)} seconds`);
});

test("a long talk is cut where it is quietest", () => {
  const recording = talk([18, true], [0.4, true, 0.01], [18, true]);
  const [first] = plan(recording);
  const cut = first.parts.at(-1)[1] / SECOND;
  assert.ok(cut > 18 && cut < 18.4, `cut at ${cut} seconds`);
});

test("long silences are left out", () => {
  const pieces = plan(talk([5, true], [300, false], [5, true]));
  assert.equal(pieces.length, 2);
  assert.ok(pieces.reduce((sum, piece) => sum + long(piece), 0) < 13);
});

test("a short thought, a breath and another short thought are heard together", () => {
  const pieces = plan(talk([4, true], [3, false], [4, true]));
  assert.equal(pieces.length, 1);
  assert.equal(pieces[0].parts.length, 2);
});

test("two people are never put in one line, and each line knows its live lines", () => {
  const at = (seconds) => Math.round(seconds * SECOND);
  const recording = talk([5, true], [0.5, false], [5, true], [0.5, false], [5, true]);
  const turns = [
    { id: "a", start: at(0), end: at(5), speaker: "Ana" },
    { id: "b", start: at(5.5), end: at(8), speaker: "Ben" },
    { id: "c", start: at(8), end: at(10.5), speaker: "Ben" },
    { id: "d", start: at(11), end: at(16), speaker: "Ana" },
  ];
  assert.deepEqual(
    plan({ ...recording, turns }).map(({ speaker, from }) => [speaker, from]),
    [["Ana", ["a"]], ["Ben", ["b", "c"]], ["Ana", ["d"]]],
  );
});

test("a voice the detector misses is written down all the same", () => {
  const recording = talk([5, false], [4, false, 0.05], [5, false]);
  const pieces = plan(recording);
  assert.equal(pieces.length, 1);
  assert.ok(pieces[0].parts[0][0] <= 5 * SECOND && pieces[0].parts[0][1] >= 9 * SECOND);
});

test("the steady sound of a room is not written down", () => {
  assert.deepEqual(plan(talk([60, false, 0.02])), []);
});

test("a quiet recording is made louder, a normal or silent one is left alone", () => {
  const peaks = (loud) => Array.from({ length: 100 }, (_, i) => (i % 3 ? loud : 0));
  assert.ok(gainFor(peaks(0.01)) > 30);
  assert.equal(gainFor(peaks(0.6)), 1);
  assert.equal(gainFor(peaks(0)), 1);
});

test("without a detector, loudness alone finds the speech", () => {
  const recording = talk([10, false], [5, true], [10, false]);
  const pieces = plan({ ...recording, spoken: null });
  assert.equal(pieces.length, 1);
  assert.deepEqual(plan({ ...talk([60, false]), spoken: null }), []);
});
