// Checks summing a session up: the route with a pretend model, what the page accepts, the
// prompts made from a summary, and that a saved session keeps its summary. Run by
// tests/test_sum.py, or with `node --test`.
import assert from "node:assert/strict";
import test from "node:test";
import { notesFrom, sum } from "../src/hemi/cloud/sum.js";
import { linesOf } from "../src/hemi/cloud/prompt.js";
import { Library, asText, readNotes } from "../src/hemi/site/library.js";
import { notesText, projectPrompt, stepPrompt, sumUp } from "../src/hemi/site/sum.js";

const SAID = { turns: [{ who: "Ana", text: "I will call the hall tomorrow" }, { who: "", text: "we need a page for tickets" }] };
const WROTE = {
  title: "Hall and tickets", summary: "You are planning an event.", points: ["The hall is not booked."],
  steps: [{ text: "Call the hall tomorrow", from: 1 }, { text: "Make a ticket page", from: 2 }, { text: "Odd one", from: 99 }, { text: "" }],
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

test("a summary is charged first, and who said a step comes from the line itself", async () => {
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
  assert.deepEqual(notes, { title: "", summary: "Fine.", points: [], steps: [], project: null });
  assert.equal(notesFrom("null", lines), null);
  assert.equal(readNotes({ points: ["x"] }), null);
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

test("a marked line reaches the model as one, and the transcript shows it", async () => {
  const talk = conversation();
  talk.turns[1].starred = true;
  let sent;
  await sumUp(talk, async (_, options) => { sent = options.body; return Response.json({ notes: WROTE }); });
  const { env, budget, calls } = pretend();
  assert.equal((await sum(post(sent), env, budget)).status, 200);
  const [system, user] = calls[0].messages;
  assert.match(system.content, /★/);
  assert.match(user.content, /\n1 \| Ana: [^\n]*\n2 ★ \| Someone: we need/);
  assert.match(asText(talk, time, time), /★ \[12:00\] Someone/);
});

test("a saved session keeps its summary", () => {
  const kept = new Map();
  const disk = { getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => void kept.set(key, value), removeItem: (key) => void kept.delete(key) };
  const library = new Library(disk);
  const talk = library.start(new Date("2026-12-31T00:00:00Z"));
  talk.turns.push(...conversation().turns);
  talk.notes = readNotes(WROTE);
  talk.turns[0].starred = true;
  assert.equal(library.keepOne(talk), true);
  assert.equal(new Library(disk).conversations[0].notes.summary, "You are planning an event.");
  assert.deepEqual(new Library(disk).conversations[0].turns.map((turn) => turn.starred), [true, undefined]);
});
