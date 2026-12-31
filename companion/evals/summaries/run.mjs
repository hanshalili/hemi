// Checks Hemi's summaries on made-up talks. Two steps, because the model costs allowance or credit:
//   node evals/summaries/run.mjs ask                 prints the messages for each talk, as JSON
//   node evals/summaries/run.mjs score answers.json  scores what a model wrote: { "talk id": "its text" }
import { readFileSync } from "node:fs";
import { ask, notesFrom } from "../../src/hemi/cloud/sum.js";
import { linesOf } from "../../src/hemi/cloud/prompt.js";

const talks = JSON.parse(readFileSync(new URL("talks.json", import.meta.url), "utf8"));
const linesFor = (talk) => linesOf({ turns: talk.turns.map(([who, text]) => ({ who, text })) });
const [step, file] = process.argv.slice(2);
if (step === "ask") console.log(JSON.stringify(Object.fromEntries(talks.map((talk) => [talk.id, ask(linesFor(talk))]))));
else {
  const answers = JSON.parse(readFileSync(file, "utf8"));
  let passed = 0;
  let all = 0;
  for (const talk of talks) {
    const notes = notesFrom(answers[talk.id] ?? "", linesFor(talk));
    const missed = [];
    const check = (name, ok) => { all += 1; if (ok) passed += 1; else missed.push(name); };
    check("can be read", Boolean(notes));
    for (const [part, patterns] of Object.entries(talk.has ?? {})) for (const pattern of patterns) {
      check(`${part} has ${pattern}`, new RegExp(pattern, "i").test(JSON.stringify(part === "any" ? notes : notes?.[part])));
    }
    for (const [part, patterns] of Object.entries(talk.lacks ?? {})) for (const pattern of patterns) {
      check(`${part} lacks ${pattern}`, notes && !new RegExp(pattern, "i").test(JSON.stringify(part === "any" ? notes : notes[part])));
    }
    console.log(`${missed.length ? "✗" : "✓"} ${talk.id}${missed.map((one) => `\n    ${one}`).join("")}`);
  }
  console.log(`${passed} of ${all} checks passed`);
}
