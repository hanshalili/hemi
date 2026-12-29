// Runs the browser's voice code outside a browser, on one conversation prepared by run.py.
//
//     node browser.mjs FOLDER
//
// FOLDER holds talk.json and sound.f32. The answer is written to FOLDER/answer.json.
import fs from "node:fs";
import path from "node:path";
import * as ort from "onnxruntime-node";
import { describe } from "../../src/hemi/site/voice-model.js";
import { VoiceTracker } from "../../src/hemi/site/voice-tracker.js";

const folder = process.argv[2];
const talk = JSON.parse(fs.readFileSync(path.join(folder, "talk.json"), "utf8"));
const bytes = fs.readFileSync(path.join(folder, "sound.f32"));
const sound = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4);
const take = ({ at, length }) => sound.subarray(at, at + length);

const session = await ort.InferenceSession.create(talk.model, { intraOpNumThreads: 1 });
const run = async (table, frames, bands) =>
  (await session.run({ x: new ort.Tensor("float32", table, [1, frames, bands]) })).embedding.data;
const voice = (samples) => describe(samples, run);

const voiceprints = [];
for (const person of talk.enrollment) voiceprints.push({ person: person.name, vector: await voice(take(person)) });
const tracker = new VoiceTracker(voice, voiceprints);
const turns = [];
for (const [segment, part] of talk.segments.entries()) {
  for (const turn of await tracker.turns(take(part))) turns.push({ segment, ...turn });
}
const answer = { turns, people: Object.fromEntries(tracker.people()) };
fs.writeFileSync(path.join(folder, "answer.json"), JSON.stringify(answer));
