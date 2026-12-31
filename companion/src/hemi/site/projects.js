// What Hemi remembers about a project: nothing but the saved sessions that belong to it.
//
// There is no second store. A session carries the project it belongs to (`belongs`: an id and a
// name), and everything known is read from those sessions' summaries each time. So deleting a
// session also deletes what Hemi knew from it, and a project without sessions is gone.

const LONGEST = 1400; // characters of facts that go along with a prompt
const short = (text, most) => (text.length > most ? `${text.slice(0, most - 1).trimEnd()}…` : text);

// The projects in saved sessions, the one talked about last first:
// { id, name, goal, sessions, facts: [{ text, at }] }, with the newest facts first.
export function projectsIn(conversations) {
  const found = new Map();
  const newest = conversations.filter(({ kept, belongs, notes }) => kept && belongs && notes).sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  for (const conversation of newest) {
    const { belongs, notes, forgot = [], startedAt: at } = conversation;
    const project = found.get(belongs.id) ?? { id: belongs.id, name: belongs.name, goal: "", sessions: 0, facts: [] };
    found.set(belongs.id, project);
    project.sessions += 1;
    const goal = notes.project?.goal;
    if (!project.goal && goal && !forgot.includes(goal)) project.goal = goal;
    for (const text of [notes.summary, ...notes.decided, ...notes.points, ...(notes.missing?.answer ? [`${notes.missing.ask} ${notes.missing.answer}.`] : [])]) {
      if (!forgot.includes(text) && !project.facts.some((fact) => fact.text === text)) project.facts.push({ text, at });
    }
  }
  return [...found.values()];
}

// What goes along with a new talk so that Hemi's AI can say which project it is about: a name
// and a few words for each of the last eight, and no more.
export const toCompare = (projects) => projects.slice(0, 8).map(({ name, goal, facts }) => ({
  name, about: short([goal, ...facts.map(({ text }) => text)].filter(Boolean).join(" "), 300),
}));

// What goes along with a prompt about this project.
export function backgroundFor({ name, goal, facts }) {
  const sent = [];
  let size = 0;
  for (const { text } of facts) {
    size += text.length;
    if (size > LONGEST) break;
    sent.push(text);
  }
  return { name, goal, facts: sent };
}

// Takes one fact out of what Hemi remembers, also where another session of the project says the
// same. The sessions' own summaries keep it.
export function forgetFact(id, text, conversations) {
  for (const conversation of conversations) if (conversation.belongs?.id === id) (conversation.forgot ??= []).push(text);
}

// Forgets a project. Its sessions stay, and belong to none.
export function forgetProject(id, conversations) {
  for (const conversation of conversations) if (conversation.belongs?.id === id) conversation.belongs = null;
}
