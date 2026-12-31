// Checks Hemi's summaries and prompts on made-up talks. Two steps, because the model costs
// allowance or credit:
//   node evals/summaries/run.mjs ask                 prints the messages for each talk, as JSON
//   node evals/summaries/run.mjs score answers.json  scores what a model wrote:
//                                                    { "sum": { "talk id": "its text" }, "prompt": { … },
//                                                      "project": { "talk id": { "sum": …, "prompt": … } },
//                                                      "question": { "talk id": "its text" } }
import { readFileSync } from "node:fs";
import { ask as askPrompt } from "../../src/hemi/cloud/prompt.js";
import { ask as askSum } from "../../src/hemi/cloud/sum.js";
import { askAboutProject, askQuestion, checkProject, checkPrompt, checkQuestion, checkSum, linesFor } from "./checks.mjs";

const talks = JSON.parse(readFileSync(new URL("talks.json", import.meta.url), "utf8"));
const known = JSON.parse(readFileSync(new URL("projects.json", import.meta.url), "utf8"));
const questions = JSON.parse(readFileSync(new URL("questions.json", import.meta.url), "utf8"));
const [step, file] = process.argv.slice(2);
const asked = { sum: (talk) => askSum(linesFor(talk)), prompt: (talk) => askPrompt(linesFor(talk), talk.kind) };

if (step === "ask") {
  const messages = Object.fromEntries(Object.entries(asked).map(([what, ask]) => [what, Object.fromEntries(talks.map((talk) => [talk.id, ask(talk)]))]));
  console.log(JSON.stringify({ ...messages, project: Object.fromEntries(known.talks.map((talk) => [talk.id, askAboutProject(known, talk)])), question: Object.fromEntries(questions.map((talk) => [talk.id, askQuestion(talk)])) }));
} else {
  const answers = JSON.parse(readFileSync(file, "utf8"));
  for (const [what, check, which] of [["sum", checkSum, talks], ["prompt", checkPrompt, talks], ["project", (talk, wrote) => checkProject(known, talk, wrote || { sum: "", prompt: "" }), known.talks], ["question", checkQuestion, questions]]) {
    if (!answers[what]) continue;
    let passed = 0;
    let all = 0;
    console.log(`\n${what}`);
    for (const talk of which) {
      const results = check(talk, answers[what][talk.id] ?? "");
      const missed = results.filter(([, ok]) => !ok).map(([name]) => name);
      all += results.length;
      passed += results.length - missed.length;
      console.log(`${missed.length ? "✗" : "✓"} ${talk.id}${missed.map((one) => `\n    ${one}`).join("")}`);
    }
    console.log(`${passed} of ${all} checks passed`);
  }
}
