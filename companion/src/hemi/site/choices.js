// Which AI a prompt can go to, and two menus that wait: which model with how much effort, and how
// freely Hemi may act. No model of Hemi's own is connected, so those two stay off the page until
// MODELS_CONNECTED is true, because the page shows only what works. The names are kept in this one
// file so they are easy to change. They are Greek gods: one most powerful and three with a job each.
export const MODELS_CONNECTED = false;
export const NOT_CONNECTED_YET =
  "No model is connected yet. Hemi remembers your choice on this device for when one is.";

export const MODELS = [
  { id: "zeus", name: "Zeus", about: "The most powerful, for the hardest problems" },
  { id: "athena", name: "Athena", about: "The thinker, for planning and running big work" },
  { id: "apollo", name: "Apollo", about: "For everyday tasks" },
  { id: "hermes", name: "Hermes", about: "The fast one, for quick answers" },
];

export const EFFORT_NOTE = "More effort means a more careful answer that takes longer.";
export const EFFORTS = [
  { id: "low", name: "Low" },
  { id: "medium", name: "Medium", tag: "Recommended" },
  { id: "high", name: "High" },
  { id: "extra", name: "Extra" },
  { id: "max", name: "Max" },
];

// Neither mode changes how listening starts: with one press and a short sound.
export const MODE_NOTE = "Either way, Hemi starts listening only when you press the microphone, with a short sound.";
export const MODES = [
  { id: "manual", name: "Manual", about: "Hemi asks before it does something new." },
  { id: "auto", name: "Auto", about: "Hemi goes ahead on its own and stops to ask if something looks unsafe." },
];

// The AI Hemi works with. Hemi is the one in the middle: it listens, gets the words right,
// writes the prompt and hands it to an AI the person already uses. Nothing is signed in:
// the choice only sets where a prompt opens, and the person sends it there.
export const PARTNERS = [
  { id: "claude", name: "Claude", about: "Anthropic", href: "https://claude.ai/new", fill: "https://claude.ai/new?q=" },
  { id: "claude-code", name: "Claude Code", about: "Anthropic, for building software", href: "https://claude.ai/code", fill: "https://claude.ai/code?prompt=" },
  { id: "chatgpt", name: "ChatGPT", about: "OpenAI", href: "https://chatgpt.com/", fill: "https://chatgpt.com/?prompt=" },
  { id: "codex", name: "Codex", about: "OpenAI, for building software", href: "https://chatgpt.com/codex" },
  { id: "gemini", name: "Gemini", about: "Google", href: "https://gemini.google.com/app" },
  { id: "grok", name: "Grok", about: "xAI", href: "https://grok.com/" },
];

// A link that opens an AI with the prompt already in its box, for the person to read and send.
// ChatGPT's own pages do not describe one. It is given `prompt` and not the better known `q`,
// because `q` was reported to send the words by itself to someone who is not signed in.
// A link longer than this may be refused, and half a prompt is worse than none.
const LONGEST_LINK = 8000;
export function linkWith(partner, prompt) {
  if (!partner.fill || !prompt.trim()) return { href: partner.href, filled: false };
  const href = partner.fill + encodeURIComponent(prompt.toWellFormed?.() ?? prompt);
  return href.length > LONGEST_LINK ? { href: partner.href, filled: false } : { href, filled: true };
}

// Every finished prompt can go to these two with one press, whichever AI is chosen below the box.
// A different choice stands beside them. The one used last comes first.
const ALWAYS = ["claude", "chatgpt"];
export function partnersFor(chosen, used = chosen) {
  const rank = ({ id }) => (id === used ? 0 : ALWAYS.includes(id) ? 1 : 2);
  return PARTNERS.filter((one) => ALWAYS.includes(one.id) || one.id === chosen).sort((a, b) => rank(a) - rank(b));
}

// What to tell someone once the AI has opened. ChatGPT keeps an unsent prompt, and then shows
// that one in place of a new one.
export function openedWith(partner, filled) {
  if (!filled) return `The prompt is copied. Paste it into ${partner.name}.`;
  const wrong = partner.id === "chatgpt" ? "empty or shows an older prompt, clear it and paste" : "empty, paste";
  return `${partner.name} opens with your prompt in its box, for you to send. If the box is ${wrong}: the prompt is copied too.`;
}

const KEY = "hemi.choices";
const FIRST = { model: "apollo", effort: "medium", mode: "manual", partner: "claude" };
const known = (list, id, otherwise) => (list.some((one) => one.id === id) ? id : otherwise);
// The ways in which tools.js can open an event and an email.
const CALENDARS = [{ id: "file" }, { id: "google" }];
const MAILS = [{ id: "mail" }, { id: "gmail" }];

// The choices are settings, never words anyone said, so they may stay on the device.
export function readChoices(storage) {
  let kept = {};
  try {
    kept = JSON.parse(storage.getItem(KEY) ?? "{}") ?? {};
  } catch {
    // Unreadable or blocked storage: start from the first choices.
  }
  return {
    model: known(MODELS, kept.model, FIRST.model),
    effort: known(EFFORTS, kept.effort, FIRST.effort),
    mode: known(MODES, kept.mode, FIRST.mode),
    partner: known(PARTNERS, kept.partner, FIRST.partner),
    used: known(PARTNERS, kept.used ?? kept.partner, FIRST.partner),
    calendar: known(CALENDARS, kept.calendar, ""),
    mail: known(MAILS, kept.mail, ""),
    // Whether Hemi has said once where sessions are saved.
    hinted: kept.hinted === true,
  };
}

export function saveChoices(storage, choices) {
  try {
    storage.setItem(KEY, JSON.stringify(choices));
  } catch {
    // Storage is full or blocked: the choice holds until the page closes.
  }
}

export const nameOfChoice = (list, id) => list.find((one) => one.id === id).name;
