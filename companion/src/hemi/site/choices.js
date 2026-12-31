// The AI Hemi works with. Hemi is the one in the middle: it listens, gets the words right,
// writes the prompt and hands it to an AI the person already uses. Nothing is signed in:
// the choice only sets where Send to opens, and the person pastes the prompt there.
export const PARTNERS = [
  { id: "claude", name: "Claude", about: "Anthropic", href: "https://claude.ai/new" },
  { id: "claude-code", name: "Claude Code", about: "Anthropic, for building software", href: "https://claude.ai/code" },
  { id: "chatgpt", name: "ChatGPT", about: "OpenAI", href: "https://chatgpt.com/" },
  { id: "codex", name: "Codex", about: "OpenAI, for building software", href: "https://chatgpt.com/codex" },
  { id: "gemini", name: "Gemini", about: "Google", href: "https://gemini.google.com/app" },
  { id: "grok", name: "Grok", about: "xAI", href: "https://grok.com/" },
];

const KEY = "hemi.choices";
const FIRST = { partner: "claude" };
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
    partner: known(PARTNERS, kept.partner, FIRST.partner),
    // Whether the first-time reminder to tell the people nearby has been shown.
    told: kept.told === true,
    // Whether a recording that the cloud wrote down is summed up without another press.
    sumsUp: kept.sumsUp !== false,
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
