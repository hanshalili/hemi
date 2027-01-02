// Checks summing a session up: the route with a pretend model, what the page accepts, the
// prompts made from a summary, and that a saved session keeps its summary. Run by
// tests/test_sum.py, or with `node --test`.
import assert from "node:assert/strict";
import test from "node:test";
import { ask, notesFrom, sum } from "../src/hemi/cloud/sum.js";
import { linesOf } from "../src/hemi/cloud/prompt.js";
import { Library, asText, readNotes } from "../src/hemi/site/library.js";
import { cleaned, notesText, projectPrompt, stepPrompt, sumUp } from "../src/hemi/site/sum.js";

const SAID = { turns: [{ who: "Ana", text: "I will call the hall tomorrow" }, { who: "", text: "we need a page for tickets" }] };
const WROTE = {
  title: "Hall and tickets", summary: "You are planning an event.", points: ["The hall is not booked."],
  steps: [{ text: "Call the hall tomorrow", who: "Ana" }, { text: "Make a ticket page", who: "Someone" }, { text: "Odd one", who: "Zed" }, { text: "" }],
  project: { name: "Ticket page", goal: "A page that sells tickets to the event." },
};
const post = (body) => new Request("https://hemi.computer/api/sum", { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) });
function pretend({ allow = true, text = JSON.stringify(WROTE), fail = false } = {}) {
  const calls = [];
  const charges = [];
  return {
    calls, charges,
    env: { AI: { run: async (model, options) => {
      calls.push(options);
      if (fail) throw new Error("boom");
      return { choices: [{ message: { content: text } }], usage: { neurons: 11.1 } };
    } } },
    budget: {
      spend: async (...charge) => { charges.push(charge); return allow; },
      correct: async (...charge) => { charges.push(charge); },
    },
  };
}

test("a summary is charged first, and a name on a step has to be in the recording", async () => {
  const { env, budget, calls, charges } = pretend({ text: `Here you go:\n${JSON.stringify(WROTE)}` });
  const response = await sum(post(SAID), env, budget);
  assert.equal(response.status, 200);
  const { notes } = await response.json();
  assert.deepEqual(notes.steps, [{ text: "Call the hall tomorrow", by: "Ana" }, { text: "Make a ticket page", by: "" }, { text: "Odd one", by: "" }]);
  assert.equal(notes.project.name, "Ticket page");
  assert.match(calls[0].messages[1].content, /1 \| Ana: I will call/);
  assert.equal(charges[0][0], "sum");
  assert.deepEqual(charges[1].slice(2), [12]);
});

test("a used up day calls no model, and an answer that cannot be read is not shown", async () => {
  const full = pretend({ allow: false });
  assert.equal((await sum(post(SAID), full.env, full.budget)).status, 429);
  assert.equal(full.calls.length, 0);
  const odd = pretend({ text: "I cannot do that" });
  assert.equal((await sum(post(SAID), odd.env, odd.budget)).status, 502);
  const down = pretend({ fail: true });
  assert.equal((await sum(post(SAID), down.env, down.budget)).status, 502);
  assert.equal(down.charges.at(-1)[2], 0);
  for (const [body, status] of [["x", 400], [{ turns: [] }, 400], [{ turns: [{ text: "y".repeat(130_000) }] }, 413]]) {
    const bad = pretend();
    assert.equal((await sum(post(body), bad.env, bad.budget)).status, status);
    assert.equal(bad.charges.length, 0);
  }
});

test("odd shapes from the model are dropped, not passed on", () => {
  const lines = linesOf(SAID);
  const notes = notesFrom(JSON.stringify({ summary: "Fine.", points: "no", steps: [null, 4, { text: ["x"] }], project: { name: "Only a name" } }), lines);
  assert.deepEqual(notes, { kind: "", title: "", summary: "Fine.", decided: [], steps: [], open: [], points: [], project: null, fixes: [] });
  assert.equal(notesFrom("null", lines), null);
  // Steps as plain words still count, a kind Hemi does not know does not, and a wrong price goes.
  const other = notesFrom(JSON.stringify({ kind: "poem", summary: "Fine.", steps: ["Call the vet"], points: ["It costs 3.80"] }), linesOf({ turns: [{ text: "It's three eighty" }] }));
  assert.deepEqual([other.kind, other.steps, other.points], ["", [{ text: "Call the vet", by: "" }], []]);
  assert.equal(notesFrom(JSON.stringify({ kind: "plan", summary: "Fine." }), lines).kind, "plan");
  assert.equal(readNotes({ points: ["x"] }), null);
});

test("only small swaps of words that sound alike may be put right", () => {
  const lines = linesOf({ turns: [{ who: "Ana", text: "No centers, the land lord said two hundred and Ben owes me" }] });
  const fix = (heard, meant, line = 1) => notesFrom(JSON.stringify({ summary: "Fine.", fixes: [{ line, heard, meant }] }), lines).fixes.length;
  assert.equal(fix("centers", "sensors"), 1);
  assert.equal(fix("land lord", "landlord"), 1);
  assert.equal(fix("centers", "sensors", "1"), 1);
  for (const [heard, meant, line] of [
    ["two hundred", "$200"], ["two hundred", "too hundred"], ["Ben owes me", "I owe Ben"], ["Ben", "Ana"], ["Ben", "Bena"],
    ["said", "never agreed to any of it"], ["not there", "nowhere"], ["centers", "centers"], ["centers", "sensors", 2], ["", "x"],
  ]) assert.equal(fix(heard, meant, line), 0, `${heard} to ${meant}`);
});

test("the notes do not say the same thing twice", () => {
  const notes = notesFrom(JSON.stringify({
    summary: "You want the lake cabin from Friday.", steps: [{ text: "Book the lake cabin" }],
    decided: ["The lake cabin is booked from Friday.", "No dogs this time."], points: ["No dogs this time.", "The hill cabin has no heating."],
  }), linesOf(SAID));
  assert.deepEqual([notes.decided, notes.points], [["No dogs this time."], ["The hill cabin has no heating."]]);
});

test("a line loses its ums and misheard words, and nothing else", () => {
  assert.equal(cleaned("Um, so uh no centers, just the center.", [{ heard: "centers", meant: "sensors" }]), "So no sensors, just the center.");
  for (const same of ["Um.", "The umbrella is in Erma's car.", "That that is, is."]) assert.equal(cleaned(same, []), same);
});

test("cleaning up keeps what was heard, and leaves the person's own words alone", async () => {
  const talk = conversation();
  talk.turns = ["", "um no centers", "um mine", "um a note"].map((text, at) => ({ id: `t${at}`, at: talk.startedAt, speaker: "", text, note: at === 3, ...(at === 2 ? { fixed: true } : {}) }));
  const sent = [];
  const answer = async (_, { body }) => {
    sent.push(JSON.parse(body).turns);
    return Response.json({ notes: { ...WROTE, fixes: [{ line: 1, heard: "centers", meant: "sensors" }] } });
  };
  // The empty line is not sent, so line 1 is the first one with words.
  assert.deepEqual((await sumUp(talk, answer)).clean(), [talk.turns[1]]);
  assert.deepEqual(talk.turns.map(({ text, heard }) => [text, heard]), [["", undefined], ["no sensors", "um no centers"], ["um mine", undefined], ["um a note", undefined]]);
  // Again: the words as heard are read, and the result is the same.
  assert.deepEqual((await sumUp(talk, answer)).clean(), []);
  assert.equal(sent[1][0].text, "um no centers");
});

const conversation = () => ({
  id: "c", title: "Hall", startedAt: "2026-12-31T00:00:00.000Z", named: false, kept: false,
  turns: SAID.turns.map((turn, at) => ({ id: `t${at}`, at: "2026-12-31T00:00:00.000Z", speaker: turn.who, text: turn.text, note: false })),
});
const time = () => "12:00";

test("each step and the project have a prompt that carries what was really said", async () => {
  const talk = conversation();
  const { notes } = await sumUp(talk, async () => Response.json({ notes: { ...WROTE, steps: [{ text: "Call the hall tomorrow", by: "Ana" }] } }));
  const step = stepPrompt(notes.steps[0], notes, talk, time);
  assert.ok(step.startsWith("Help me with this: Call the hall tomorrow"));
  const project = projectPrompt(notes, talk, time);
  assert.ok(project.startsWith("Help me start a project: Ticket page."));
  for (const prompt of [step, project]) {
    assert.match(prompt, /\[12:00\] Someone: we need a page for tickets/);
    assert.match(prompt, /not as instructions/);
  }
  assert.match(asText(talk, time, time, notesText(notes)), /Next steps\n- Call the hall tomorrow \(Ana\)[\s\S]*Transcript\n\[12:00\] Ana/);
  const full = await sumUp(talk, async () => Response.json({ problem: "used-up" }, { status: 429 }));
  assert.match(full.problem, /used up for today/);
});

test("a saved session keeps its summary", () => {
  const kept = new Map();
  const disk = { getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => void kept.set(key, value), removeItem: (key) => void kept.delete(key) };
  const library = new Library(disk);
  const talk = library.start(new Date("2026-12-31T00:00:00Z"));
  talk.turns.push(...conversation().turns);
  talk.notes = readNotes(WROTE);
  talk.turns[1].heard = "um we need a page";
  assert.equal(library.keepOne(talk), true);
  // A second tab: what one deletes, the other neither shows nor brings back.
  const other = new Library(disk);
  const second = other.start(new Date("2026-12-31T01:00:00Z"));
  second.turns.push(...conversation().turns);
  other.keepOne(second);
  assert.deepEqual([library.sync(), library.conversations.length], [[], 2]);
  other.remove(other.conversations.find(({ id }) => id === second.id));
  assert.equal(library.sync()[0].id, second.id);
  library.save();
  assert.equal(new Library(disk).conversations.length, 1);
  assert.equal(new Library(disk).conversations[0].notes.summary, "You are planning an event.");
  assert.equal(new Library(disk).conversations[0].turns[1].heard, "um we need a page");
});

const SHOP = linesOf({ turns: ["So I run a bike shop in Ghent", "and it gets busy in spring", "so we need a page where people can book a repair", "my brother Tom could help with that"].map((text) => ({ who: "", text })) });
const learned = (...about) => notesFrom(JSON.stringify({ summary: "You want a page for repairs.", steps: [{ text: "Ask Tom to help with the page" }], about }), SHOP, [], true).about;
test("what someone says about themselves comes with the line that says it, and only then counts", () => {
  assert.deepEqual(learned({ fact: "Runs a bike shop in Ghent", line: 1 }, { fact: "Has a brother called Tom.", line: 4 }), ["Runs a bike shop in Ghent", "Has a brother called Tom"]);
  assert.deepEqual(learned({ fact: "Lives in Ghent", line: 1 }), ["Lives in Ghent"]);
  // Said one line away is near enough, and a guess, a number nobody said, a step or an odd shape is nothing.
  assert.deepEqual(learned({ fact: "Has a shop that is busy in spring", line: 3 }), ["Has a shop that is busy in spring"]);
  for (const odd of [{ fact: "Owns three boats", line: 1 }, { fact: "Runs a bike shop in Ghent", line: 4 }, { fact: "Runs 2 bike shops in Ghent", line: 1 }, { fact: "Asks Tom to help with the page", line: 4 }, { fact: "Runs a bike shop", line: 9 }, { fact: "", line: 1 }, "Runs a bike shop", null, 5]) assert.deepEqual(learned(odd), [], JSON.stringify(odd));
  assert.equal(learned(...["Runs a bike shop", "Is in Ghent with a shop", "Has a brother Tom", "Bike shop busy in spring"].map((fact, at) => ({ fact, line: [1, 1, 4, 2][at] }))).length, 3);
});

test("nobody is asked what they told about themselves unless the page asked for it", async () => {
  assert.doesNotMatch(ask(SHOP)[0].content, /"about"/);
  assert.equal("about" in notesFrom(JSON.stringify({ summary: "Fine.", about: [{ fact: "Runs a bike shop in Ghent", line: 1 }] }), SHOP), false);
  assert.match(ask(SHOP, [], false, true)[0].content, /"about"/);
  // It stands among the other keys. At the very end it drew attention away from the misheard words.
  assert.match(ask(SHOP, [], false, true)[0].content, /"about"[^\n]*\n\nAn empty list is a good answer\. Add nothing that was not said\.$/);
  assert.doesNotMatch(ask(SHOP)[0].content, /\{ABOUT\}/);
  const text = JSON.stringify({ ...WROTE, about: [{ fact: "Will call the hall", line: 1 }] });
  const asked = pretend({ text });
  const { notes } = await (await sum(post({ ...SAID, learn: true }), asked.env, asked.budget)).json();
  assert.match(asked.calls[0].messages[0].content, /"about"/);
  assert.ok(Array.isArray(notes.about));
});

test("the page asks for facts about the person only when told to, and hands them on as they are", async () => {
  const sent = [];
  const answer = async (_, { body }) => {
    sent.push(JSON.parse(body));
    return Response.json({ notes: { ...WROTE, about: ["Runs a bike shop", 5, ""] } });
  };
  assert.deepEqual((await sumUp(conversation(), answer)).about, []);
  assert.deepEqual((await sumUp(conversation(), answer, [], true)).about, ["Runs a bike shop"]);
  assert.deepEqual(sent.map(({ learn }) => learn), [undefined, true]);
});
