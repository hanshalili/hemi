// What Hemi's summary and prompt of a made-up talk (talks.json) have to hold, leave out and be.
import { ask as askSum, notesFrom, projectsOf } from "../../src/hemi/cloud/sum.js";
import { ask as askPrompt, linesOf, promptFrom } from "../../src/hemi/cloud/prompt.js";

export const linesFor = (talk) => linesOf({ turns: talk.turns.map(([who, text]) => ({ who, text })) });

// What is wrong with the summary of one talk, as [what was checked, whether it held].
export function checkSum(talk, wrote) {
  const notes = notesFrom(wrote, linesFor(talk));
  const inside = (part) => JSON.stringify(part === "any" ? notes : notes?.[part]);
  return [
    ["can be read", Boolean(notes)],
    [`kind is ${talk.kind}, not ${notes?.kind}`, notes?.kind === talk.kind],
    ...Object.entries(talk.has).flatMap(([part, all]) => all.map((one) => [`${part} has ${one}`, new RegExp(one, "i").test(inside(part))])),
    ...Object.entries(talk.lacks).flatMap(([part, all]) => all.map((one) => [`${part} lacks ${one}`, notes && !new RegExp(one, "i").test(inside(part))])),
  ];
}
export function checkPrompt(talk, wrote) {
  const prompt = promptFrom(wrote, linesFor(talk)) ?? "";
  const words = prompt.split(/\s+/).filter(Boolean).length;
  return [
    ["can be read", Boolean(prompt)],
    [`at most ${talk.prompt.most} words, not ${words}`, words <= talk.prompt.most],
    ...talk.prompt.has.map((one) => [`has ${one}`, new RegExp(one, "i").test(prompt)]),
    ...talk.prompt.lacks.map((one) => [`lacks ${one}`, !new RegExp(one, "im").test(prompt)]),
  ];
}

// Talks that may go on with an earlier project (projects.json).
const compared = (projects) => projectsOf({ projects: projects.map(({ name, goal, facts }) => ({ name, about: [goal, ...facts].join(" ") })) });
// The same summary with earlier projects beside it, which must not change the notes.
export const askBeside = ({ projects }, talk) => askSum(linesFor(talk), compared(projects));
export const sureBeside = ({ projects }, talk, wrote) => notesFrom(wrote, linesFor(talk), compared(projects))?.continues?.sure === true;
export const askAboutProject = ({ projects }, talk) => {
  const lines = linesOf({ turns: [{ who: "", text: talk.text }] });
  return { sum: askSum(lines, compared(projects)), prompt: askPrompt(lines, talk.kind, projects[talk.project] ?? null) };
};
export function checkProject({ projects }, talk, wrote) {
  const lines = linesOf({ turns: [{ who: "", text: talk.text }] });
  const found = notesFrom(wrote.sum, lines, compared(projects))?.continues ?? null;
  const known = projects[talk.project];
  const prompt = promptFrom(wrote.prompt, known ? [...lines, ...[known.goal, ...known.facts].map((text) => ({ text }))] : lines) ?? "";
  const words = prompt.split(/\s+/).filter(Boolean).length;
  return [
    // A project Hemi is wrongly sure of is the one mistake the person would not be asked about.
    [`project ${talk.project}, not ${JSON.stringify(found)}`, talk.sure ? found?.at === talk.project && found.sure : !found?.sure],
    [`at most 100 words, not ${words}`, words <= 100],
    ...talk.has.map((one) => [`has ${one}`, new RegExp(one, "i").test(prompt)]),
    ...talk.lacks.map((one) => [`lacks ${one}`, !new RegExp(one, "i").test(prompt)]),
  ];
}

// Talks where one question would help, and talks where Hemi has to stay quiet (questions.json).
const spoken = (talk) => linesOf({ turns: [{ who: "", text: talk.text }] });
export const askQuestion = (talk) => askSum(spoken(talk));
export const questionIn = (talk, wrote) => notesFrom(wrote, spoken(talk))?.missing ?? null;
export const askAnswered = (talk, missing) => askPrompt(spoken(talk), talk.kind, null, { ask: missing.ask, answer: missing.options[0] });
export const checkQuestion = (talk, wrote) => [[`${talk.asks ? "asks" : "stays quiet"}, not ${JSON.stringify(questionIn(talk, wrote))}`, Boolean(questionIn(talk, wrote)) === talk.asks]];
