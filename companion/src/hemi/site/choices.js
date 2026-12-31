// What the menus under the typing box offer: which model, how much effort, and how freely
// Hemi may act. Nothing here is connected to a model yet. The names are kept in this one file
// so they are easy to change; Hans picked Greek gods: one most powerful and three with a job each.
export const NOT_CONNECTED_YET =
  "No model is connected yet. Hemi remembers your choice on this device for when one is.";

// Hemi's one answer to a typed message, until its chat is connected.
export const NOT_CONNECTED =
  "I can't answer yet. Talking to me here is a preview of how Hemi will work, and nothing is connected yet. Listening works today: press Listen, or the microphone symbol in the typing box.";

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
// the choice only sets where Hand off opens, and the person pastes the prompt there.
export const PARTNER_NOTE =
  "Hemi listens and writes the prompt, then hands it to the AI you use. No account is connected: Hand off copies the prompt and opens the one you pick.";
export const PARTNERS = [
  { id: "claude", name: "Claude", about: "Anthropic", href: "https://claude.ai/new", fill: "https://claude.ai/new?q=" },
  { id: "claude-code", name: "Claude Code", about: "Anthropic, for building software", href: "https://claude.ai/code", fill: "https://claude.ai/code?prompt=" },
  { id: "chatgpt", name: "ChatGPT", about: "OpenAI", href: "https://chatgpt.com/" },
  { id: "codex", name: "Codex", about: "OpenAI, for building software", href: "https://chatgpt.com/codex" },
  { id: "gemini", name: "Gemini", about: "Google", href: "https://gemini.google.com/app" },
  { id: "grok", name: "Grok", about: "xAI", href: "https://grok.com/" },
];

// A link that opens an AI with the prompt already in its box, for the person to read and send.
// `fill` is only on the ones whose own help pages describe such a link. ChatGPT takes one too, but
// was reported to send it at once to someone who is not signed in, so there people still paste.
// A link longer than this may be refused, and half a prompt is worse than none.
const LONGEST_LINK = 8000;
export function linkWith(partner, prompt) {
  if (!partner.fill || !prompt.trim()) return { href: partner.href, filled: false };
  const href = partner.fill + encodeURIComponent(prompt.toWellFormed?.() ?? prompt);
  return href.length > LONGEST_LINK ? { href: partner.href, filled: false } : { href, filled: true };
}

const KEY = "hemi.choices";
const FIRST = { model: "apollo", effort: "medium", mode: "manual", partner: "claude", told: false };
const known = (list, id, otherwise) => (list.some((one) => one.id === id) ? id : otherwise);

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
