// Checks Hemi's summaries and prompts on made-up talks. Two steps, because the model costs
// allowance or credit:
//   node evals/summaries/run.mjs ask                 prints the messages for each talk, as JSON
//   node evals/summaries/run.mjs score answers.json  scores what a model wrote:
//                                                    { "sum": { "talk id": "its text" }, "prompt": { … } }
import { readFileSync } from "node:fs";
import { ask as askPrompt } from "../../src/hemi/cloud/prompt.js";
import { ask as askSum } from "../../src/hemi/cloud/sum.js";
import { checkPrompt, checkSum, linesFor } from "./checks.mjs";

const talks = JSON.parse(readFileSync(new URL("talks.json", import.meta.url), "utf8"));
const [step, file] = process.argv.slice(2);
const asked = { sum: (talk) => askSum(linesFor(talk)), prompt: (talk) => askPrompt(linesFor(talk), talk.kind) };

if (step === "ask") {
  console.log(JSON.stringify(Object.fromEntries(Object.entries(asked).map(([what, messages]) => [what, Object.fromEntries(talks.map((talk) => [talk.id, messages(talk)]))]))));
} else {
  const answers = JSON.parse(readFileSync(file, "utf8"));
  for (const [what, check] of [["sum", checkSum], ["prompt", checkPrompt]]) {
    if (!answers[what]) continue;
    let passed = 0;
    let all = 0;
    console.log(`\n${what}`);
    for (const talk of talks) {
      const results = check(talk, answers[what][talk.id] ?? "");
      const missed = results.filter(([, ok]) => !ok).map(([name]) => name);
      all += results.length;
      passed += results.length - missed.length;
      console.log(`${missed.length ? "✗" : "✓"} ${talk.id}${missed.map((one) => `\n    ${one}`).join("")}`);
    }
    console.log(`${passed} of ${all} checks passed`);
  }
}
