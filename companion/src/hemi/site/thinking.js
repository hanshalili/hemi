// Asks Hemi's server for what a model works out from a session's words: the ideas, who raised
// and backed them, and at the end a plan for a first version. hemi.js calls this only for a
// session heard while the cloud is on, which the group was asked about before it started.
// Whenever the server refuses, fails or has used up its free day, nothing is returned and the
// page goes on with the plain rules in notes.js. Nothing here is stored: it lasts as long as
// the page does.

const GAP = 60_000; // at most one question a minute while people talk
const FIRST = 4; // spoken lines before the first question
const FRESH = 3; // new spoken lines before the next one
const MOST = 400; // the server reads at most this many lines

const thoughts = new WeakMap();
// True once the free day ran out, until the page is loaded again.
let usedUp = false;

const of = (conversation) => {
  if (!thoughts.has(conversation)) thoughts.set(conversation, { notes: null, plan: null, read: 0, asked: 0, wait: GAP, asking: null });
  return thoughts.get(conversation);
};
const spoken = (conversation) => conversation.turns.filter((turn) => !turn.note && turn.text.trim());
const changed = () => dispatchEvent(new CustomEvent("hemi-thought"));

async function post(kind, lines) {
  const turns = lines.slice(-MOST).map((turn) => ({ id: turn.id, who: turn.speaker || "", text: turn.text }));
  const response = await fetch("/api/think", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ kind, turns }),
  });
  if (response.status === 429) usedUp = true;
  return response.ok ? response.json() : null;
}

function ask(conversation, kind) {
  const thought = of(conversation);
  const lines = spoken(conversation);
  thought.asked = Date.now();
  thought.asking = post(kind, lines)
    .then((answer) => {
      if (kind === "live" && answer?.notes) Object.assign(thought, { notes: answer.notes, read: lines.length, wait: GAP });
      else if (kind === "plan" && answer?.plan) thought.plan = answer.plan;
      // A failure doubles the wait, so a server in trouble is not asked every minute.
      else thought.wait = Math.min(thought.wait * 2, GAP * 8);
    })
    .catch(() => { thought.wait = Math.min(thought.wait * 2, GAP * 8); })
    .finally(() => { thought.asking = null; changed(); });
  return thought.asking;
}

// Call on each new line of a session that is being heard with the cloud on.
export function follow(conversation) {
  const thought = of(conversation);
  const lines = spoken(conversation).length;
  if (usedUp || thought.asking || lines < FIRST || lines - thought.read < FRESH) return;
  if (Date.now() - thought.asked < thought.wait) return;
  ask(conversation, "live");
}

// Call once when listening stops: reads the last lines, then writes the plan if some idea
// was backed.
export async function finish(conversation) {
  const thought = of(conversation);
  await thought.asking;
  if (usedUp || spoken(conversation).length < 2) return;
  if (spoken(conversation).length > thought.read) await ask(conversation, "live");
  if (!usedUp && thought.notes?.ideas.some((idea) => idea.standing === "agreed")) await ask(conversation, "plan");
}

// The model's notes for this session in the shape notes.js gives, or null when there are none.
// A line that was deleted since takes its idea with it.
export function thoughtOf(conversation) {
  const notes = thoughts.get(conversation)?.notes;
  if (!notes) return null;
  const there = new Set(conversation.turns.map((turn) => turn.id));
  const ideas = notes.ideas.filter((idea) => there.has(idea.turn));
  const about = ideas.find((idea) => idea.turn === notes.aboutTurn) ?? ideas[0];
  return {
    ...notes,
    ideas,
    about: about ? about.text : "",
    aboutTurn: about?.turn,
    questions: notes.questions.filter((one) => there.has(one.turn)),
  };
}

// The model's plan for a first version: { name, summary, parts, later, ask }, or null.
export const planOf = (conversation) => thoughts.get(conversation)?.plan ?? null;

// The plan as plain text, for the prompt that is handed to another AI.
export function planAsText(plan) {
  const list = (title, rows) => (rows.length ? [title, ...rows, ""] : []);
  return [
    `A plan for the first version${plan.name ? `, "${plan.name}"` : ""}:`,
    ...(plan.summary ? [plan.summary] : []),
    "",
    ...list("It does:", plan.parts.map((part) => `- ${part.text} (raised by ${part.by})`)),
    ...list("Left for later:", plan.later.map((part) => `- ${part.text} (raised by ${part.by})`)),
    ...list("To settle first:", plan.ask.map((question) => `- ${question}`)),
  ].join("\n");
}
