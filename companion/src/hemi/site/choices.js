// What the menus under the typing box offer: which model, how much effort, and how freely
// Hemi may act. Nothing here is connected to a model yet. The names are kept in this one file
// so they are easy to change; Hans picked Greek gods: one most powerful and three with a job each.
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

// Neither mode changes the question Hemi asks before it listens: whether everyone agreed.
export const MODE_NOTE = "Either way, Hemi asks whether everyone agreed before it listens.";
export const MODES = [
  { id: "manual", name: "Manual", about: "Hemi asks before it does something new." },
  { id: "auto", name: "Auto", about: "Hemi goes ahead on its own and stops to ask if something looks unsafe." },
];

const KEY = "hemi.choices";
const FIRST = { model: "apollo", effort: "medium", mode: "manual", pinned: [] };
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
    pinned: Array.isArray(kept.pinned) ? kept.pinned.filter((title) => typeof title === "string") : [],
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
