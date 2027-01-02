// Hemi's search through the person's earlier sessions, for a question such as "what did Ben say
// about the paint?". Run by tests/test_look_back.py, or with `node --test`.
import assert from "node:assert/strict";
import test from "node:test";
import { canLookIn, lookBack, sourceOf } from "../src/hemi/site/look-back.js";

process.env.TZ = "America/Los_Angeles";
let count = 0;
const turns = (lines) => lines.map((text) => { const [speaker, words] = text.includes(": ") ? text.split(": ") : ["", text]; count += 1; return { id: `t${count}`, at: "2026-12-20T18:00:00.000Z", speaker, text: words }; });
const session = (title, startedAt, lines, more = {}) => ({ id: title.toLowerCase(), title, startedAt, turns: turns(lines), chat: [], notes: null, ...more });
const notes = (summary, more = {}) => ({ notes: { summary, decided: [], open: [], points: [], steps: [], ...more } });

const HALL = session("Hall", "2026-12-20T18:00:00.000Z", ["Ana: We paint the hall on Saturday", "Ben: The paint is forty dollars", "Ana: Then I pay it", "Ben: And the ladder is at Tom's place", "Ana: Good, see you there"], notes("Ana and Ben plan to paint the hall."));
const QUIZ = session("Quiz night", "2026-12-28T03:30:00.000Z", ["I want a quiz night for my street", "Maybe with soup"], notes("An idea for a quiz night with soup.", { steps: [{ text: "Ask the library for the room", by: "" }] }));
const SHED = session("Shed", "2026-11-03T18:00:00.000Z", ["Ana: The shed needs a new roof", "Tom: I know a roofer"]);
const ALL = [SHED, HALL, QUIZ];
const look = (wanted, all = ALL) => lookBack(all, { words: "", from: "", to: "", ...wanted });
const titles = (found) => found.map(({ title }) => title);

test("the session that was asked about comes first, with its best lines in the order they were said", () => {
  const found = look({ words: "Ben paint price dollars" });
  assert.equal(found[0].title, "Hall");
  assert.equal(found[0].day, "2026-12-20");
  const said = found[0].lines.map(({ who, text }) => `${who}: ${text}`);
  assert.ok(said.includes("Ben: The paint is forty dollars"));
  assert.ok(said.indexOf("Ana: We paint the hall on Saturday") < said.indexOf("Ben: The paint is forty dollars"));
  assert.equal(found[0].lines[0].who, "Hemi's summary");
});

test("a day is the day where the person is", () => {
  // Half past three in the night in UTC is still the evening before in California.
  assert.deepEqual(titles(look({ from: "2026-12-27", to: "2026-12-27" })), ["Quiz night"]);
  assert.deepEqual(titles(look({ from: "2026-12-28", to: "2026-12-31" })), []);
  assert.deepEqual(titles(look({ from: "2026-12-01" })), ["Quiz night", "Hall"], "the newest first");
  assert.deepEqual(titles(look({ words: "submarine", from: "2026-12-01", to: "2026-12-31" })), ["Quiz night", "Hall"], "no such word anywhere, so the days count");
});

test("a day that the AI got wrong hides no session that fits the words", () => {
  // Gemma writes today's date now and then, when nobody named a day.
  const today = session("Bike page", "2027-01-02T18:00:00.000Z", ["I want a page for repairs"]);
  const all = [...ALL, today];
  assert.deepEqual(titles(look({ words: "paint dollars Ben", from: "2027-01-02", to: "2027-01-02" }, all)), ["Hall", "Bike page"]);
  assert.deepEqual(titles(look({ words: "roof", from: "2026-12-01", to: "2026-12-31" })), ["Shed", "Quiz night", "Hall"]);
  // What fits in those days stays alone, also when other days have the words too.
  const later = session("Hall again", "2026-12-29T18:00:00.000Z", ["Ben: The paint is fifty dollars now"]);
  assert.deepEqual(titles(look({ words: "paint dollars Ben", from: "2026-12-29", to: "2026-12-29" }, [...all, later])), ["Hall again"]);
});

test("only what an AI has read before is looked through, so a search sends no words that were kept from it", () => {
  assert.equal(canLookIn(HALL), true, "it was summed up");
  assert.equal(canLookIn(SHED), false, "someone said stop, or the sound stayed on the device");
  assert.equal(canLookIn({ ...SHED, chat: [{ id: "c", by: "you", text: "Which roofer?" }] }), true, "its words went along with a question");
  assert.equal(canLookIn({ ...SHED, talk: true }), true, "typed to Hemi");
});

test("what stands nowhere is not found, and a question without words or days finds nothing", () => {
  assert.deepEqual(look({ words: "submarine" }), []);
  assert.deepEqual(look({}), []);
});

test("words that only the summary, a step, the title or the chat about a session has are found too", () => {
  assert.deepEqual(titles(look({ words: "library" })), ["Quiz night"]);
  assert.deepEqual(titles(look({ words: "shed" })), ["Shed"]);
  const asked = session("Garden", "2026-12-01T18:00:00.000Z", ["Ana: We need soil"], { chat: [{ id: "c1", by: "you", text: "How much compost is that?" }, { id: "c2", by: "hemi", text: "About two bags." }] });
  const [garden] = look({ words: "compost" }, [asked]);
  assert.ok(garden.lines.some(({ who, text }) => who === "You" && /compost/.test(text)));
  const talk = session("Trip", "2026-12-02T18:00:00.000Z", [], { talk: true, turns: [{ id: "a", speaker: "You", text: "Where can I see whales?" }, { id: "b", speaker: "Hemi", by: "hemi", text: "In Monterey, in winter." }] });
  assert.ok(look({ words: "whales" }, [talk])[0].lines.some(({ who }) => who === "Hemi"));
});

test("only as much is sent as the server takes", () => {
  const long = Array.from({ length: 12 }, (_, at) => session(`Talk ${at}`, `2026-12-${String(at + 1).padStart(2, "0")}T18:00:00.000Z`, Array.from({ length: 80 }, (_, line) => `Ana: paint ${line} ${"and more words about it ".repeat(20)}`)));
  const found = look({ words: "paint" }, long);
  assert.ok(found.length > 1 && found.length <= 5, String(found.length));
  const size = found.flatMap(({ lines }) => lines).reduce((sum, { text }) => sum + text.length, 0);
  assert.ok(size > 1500 && size <= 4000, String(size));
});

test("the line an answer came from is the one that says the same", () => {
  const [hall] = look({ words: "paint ladder" });
  assert.equal(sourceOf(hall, "The paint was forty dollars, Ben said."), HALL.turns[1].id);
  assert.equal(sourceOf(hall, "The ladder is at Tom's place."), HALL.turns[3].id);
  // The summary is no line that could be shown.
  assert.notEqual(sourceOf(hall, "Ana and Ben plan to paint the hall."), undefined);
  assert.equal(sourceOf({ ...hall, lines: [{ who: "Hemi's summary", text: "x" }] }, "x"), null);
});
