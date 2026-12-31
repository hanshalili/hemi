// What Hemi's summary and prompt of a made-up talk (talks.json) have to hold, leave out and be.
import { notesFrom } from "../../src/hemi/cloud/sum.js";
import { linesOf, promptFrom } from "../../src/hemi/cloud/prompt.js";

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
