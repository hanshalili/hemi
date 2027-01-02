// The summary of a session: what mattered, what to do next, and a ready prompt for each step
// or for starting the project. Hemi's AI writes the summary, on Hemi's server at Cloudflare
// (Gemma, an open model from Google), after Stop or when the person presses "Sum up". The same answer
// says which words were misheard, and the transcript is cleaned up here. The prompts are
// put together here, on the device, from that summary and the words that were really said.
import { ownerHeaders } from "./claude.js";
import { readNotes } from "./library.js";
import { toRead, wordsSaid } from "./tidy.js";

const PROBLEMS = {
  "used-up": "Hemi's free AI is used up for today. It starts again at midnight UTC. Your session is still here.",
  "too-long": "This session is too long for Hemi's AI to sum up in one go. Your session is still here.",
};
const FAILED = "Hemi's AI did not answer. Your session is still here. Try again in a moment.";

// Answers { notes, continues, about } or { problem } with words to show the person. `projects` are
// earlier ones to compare with, and `continues` is which of them this talk goes on with:
// { at, sure } or null. `about` is what the person told about themselves, looked for only when
// `learning` is on, and memory.js decides what becomes of it.
export async function sumUp(conversation, ask = fetch, projects = [], learning = false) {
  // The words as they were heard, also when this session was cleaned up before.
  const sent = conversation.turns.filter((turn) => turn.text.trim()).map((turn) => ({ turn, now: turn.text, heard: turn.heard ?? turn.text }));
  const turns = sent.map(({ turn, heard }) => ({ who: turn.speaker || (turn.note ? "Note" : ""), text: heard }));
  try {
    const response = await ask("/api/sum", {
      method: "POST",
      headers: { "content-type": "application/json", ...ownerHeaders() },
      body: JSON.stringify({ ...(conversation.talk ? toRead(conversation) : { turns }), ...(projects.length ? { projects } : {}), ...(learning ? { learn: true } : {}) }),
    });
    const body = await response.json().catch(() => ({}));
    const notes = response.ok ? readNotes(body.notes) : null;
    const about = learning && Array.isArray(body.notes?.about) ? body.notes.about.filter((fact) => typeof fact === "string" && fact) : [];
    return notes ? { notes, by: body.by, about, continues: projects[body.notes.continues?.at] ? body.notes.continues : null, clean: () => (conversation.talk ? [] : cleanUp(sent, body.notes.fixes)) } : { problem: PROBLEMS[body.problem] ?? FAILED };
  } catch {
    return { problem: FAILED };
  }
}

const FILLER = /(^|[\s,])(?:um+|uh+|uhm|erm)(?=[\s,.!?]|$)[,.]?/gi;
// One line without "um" and with the misheard words put right.
export function cleaned(text, fixes) {
  let better = text;
  for (const { heard, meant } of fixes) {
    const exact = heard.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    better = better.replace(new RegExp(`(?<![\\p{L}\\p{N}])${exact}(?![\\p{L}\\p{N}])`, "gu"), () => meant);
  }
  const plain = better.replace(FILLER, "$1").replace(/\s+([,.!?])/g, "$1").replace(/,\s*,/g, ",").replace(/\s+/g, " ").replace(/^[\s,.]+/, "").trim();
  if (!plain) return text;
  return /^\p{Lu}/u.test(text) ? plain[0].toUpperCase() + plain.slice(1) : plain;
}

// Cleans up the lines that were summed up and answers the ones that changed. What was heard is
// kept beside each. A note, and a line the person fixed or changed meanwhile, stays as it is.
function cleanUp(sent, fixes) {
  const all = Array.isArray(fixes) ? fixes.filter((fix) => typeof fix?.heard === "string" && fix.heard && typeof fix.meant === "string") : [];
  const changed = [];
  sent.forEach(({ turn, now, heard }, at) => {
    if (turn.note || turn.fixed || turn.text !== now) return;
    const better = cleaned(heard, all.filter((fix) => fix.line === at + 1));
    if (better === now) return;
    turn.text = better;
    if (better === heard) delete turn.heard;
    else turn.heard = heard;
    changed.push(turn);
  });
  return changed;
}

function background(notes, conversation, tellTime) {
  return [
    conversation.talk ? "Background, from a chat with Hemi that it summed up:" : "Background, from a recording that Hemi wrote down and summed up:",
    notes.summary,
    ...(notes.decided.length ? ["Decided:", ...notes.decided.map((one) => `- ${one}`)] : []),
    ...(notes.open.length ? ["Still open:", ...notes.open.map((one) => `- ${one}`)] : []),
    ...(notes.points.length ? ["Also said:", ...notes.points.map((point) => `- ${point}`)] : []),
    "",
    ...wordsSaid(conversation, tellTime),
    "",
  ];
}

// A prompt that asks an AI to help with one of the next steps.
export function stepPrompt(step, notes, conversation, tellTime) {
  return [
    `Help me with this: ${step.text}`,
    "",
    "Do as much of it as you can right now: write the draft, make the list, or do the research. If you cannot do part of it yourself, tell me exactly what to do, in order. Ask me first only if something is missing that would change the result.",
    "",
    ...background(notes, conversation, tellTime),
  ].join("\n");
}

// A prompt that asks an AI to start the project the session was about.
export function projectPrompt(notes, conversation, tellTime) {
  return [
    `Help me start a project: ${notes.project.name}.`,
    notes.project.goal,
    "",
    "Do this:",
    "1. Tell me in two or three sentences what you understand I want.",
    "2. Ask me about anything unclear that would change what gets made. If nothing is, go on.",
    "3. Make a short plan, starting with the smallest version that is useful.",
    "4. Then make that first version.",
    "",
    ...(notes.steps.length ? ["Steps that came up:", ...notes.steps.map((step) => `- ${step.text}`), ""] : []),
    ...background(notes, conversation, tellTime),
  ].join("\n");
}

// The summary as plain text, put in front of the transcript when it is copied or downloaded.
export function notesText(notes) {
  return [
    "Summary", notes.summary, "",
    ...(notes.steps.length ? ["Next steps", ...notes.steps.map((step) => `- ${step.text}${step.by ? ` (${step.by})` : ""}`), ""] : []),
    ...(notes.decided.length ? ["Decided", ...notes.decided.map((one) => `- ${one}`), ""] : []),
    ...(notes.open.length ? ["Still open", ...notes.open.map((one) => `- ${one}`), ""] : []),
    ...(notes.points.length ? ["Also worth keeping", ...notes.points.map((point) => `- ${point}`), ""] : []),
  ].join("\n");
}
