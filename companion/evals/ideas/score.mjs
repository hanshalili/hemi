// Scores how well Hemi finds a group's ideas in made-up conversations: the plain rules in
// site/notes.js against the models' saved answers in answers.json. Calls no model and costs
// nothing. Run from companion/: node evals/ideas/score.mjs
import { readFileSync } from "node:fs";
import { notesFrom } from "../../src/hemi/cloud/think.js";
import { workOut } from "../../src/hemi/site/notes.js";

const here = (name) => JSON.parse(readFileSync(new URL(name, import.meta.url), "utf8"));
const conversations = here("conversations.json");
const answers = here("answers.json");

// The earlier prompt wording gave "standing"; the one in use gives "dropped".
const current = (answer) => answer.replaceAll(/"standing":\s*"(\w+)"/g, (_, standing) => `"dropped": ${standing === "dropped"}`);
const readers = {
  rules: (name, lines) => workOut(lines.map((line) => ({ id: line.id, speaker: line.who, text: line.text }))),
  gemma: (name, lines) => notesFrom(answers.gemma[name], lines),
  qwen: (name, lines) => notesFrom(current(answers.qwen[name]), lines),
};

const rows = [];
for (const [reader, read] of Object.entries(readers)) {
  const total = { real: 0, found: 0, standing: 0, credited: 0, backers: 0, madeUp: 0, settled: 0, neurons: 0 };
  for (const [name, { turns, key }] of Object.entries(conversations)) {
    const lines = turns.map(([id, who, text]) => ({ id, who: who === "Someone" ? "" : who, text }));
    const who = new Map(turns.map(([id, speaker]) => [id, speaker]));
    const notes = read(name, lines);
    total.real += key.ideas.length;
    total.madeUp += notes.ideas.filter((idea) => !key.ideas.some((real) => real.turn === idea.turn)).length;
    total.settled += notes.settled === key.settled ? 1 : 0;
    total.neurons += answers[reader]?.neurons[name] ?? 0;
    for (const real of key.ideas) {
      const idea = notes.ideas.find((one) => one.turn === real.turn);
      if (!idea) continue;
      total.found += 1;
      total.credited += idea.by === who.get(real.turn) ? 1 : 0;
      total.standing += idea.standing === real.standing ? 1 : 0;
      // Every backer named must be a real one, and at least one real one must be named.
      const named = idea.backedBy ? idea.backedBy.split(/, | and /) : [];
      total.backers += named.every((person) => real.backers.includes(person)) && (named.length > 0 || real.backers.length === 0) ? 1 : 0;
    }
  }
  rows.push({ reader, ...total });
}
console.table(rows);
