// Projects: what Hemi builds, listed in the sidebar, each with an icon for its kind and its
// own versions.
//
// Nothing builds projects online yet, so the ones below are made up and the page labels them
// as examples. The people in them are invented. What is real here is how a project's kind is
// worked out from its words, and how versions are numbered: the first bare-bones build is
// version 1 and each later patch is the next one, as `hemi build` does on the Mac.
export const NOT_CONNECTED =
  "I can't answer yet. Talking to me here is a preview of how Hemi will work, and nothing is connected yet. Listening works today: press the sound-wave symbol in the typing box.";

// One icon per kind of project, drawn as a single stroked path.
export const KINDS = {
  app: { name: "App", icon: "M8 3h8a1 1 0 011 1v16a1 1 0 01-1 1H8a1 1 0 01-1-1V4a1 1 0 011-1zM11 18h2" },
  website: { name: "Website", icon: "M12 3a9 9 0 100 18 9 9 0 000-18zM3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18" },
  game: { name: "Game", icon: "M7 8h10a4 4 0 014 4v2a3 3 0 01-5.5 1.5L15 15H9l-.5.5A3 3 0 013 14v-2a4 4 0 014-4zM8 10.5v3M6.5 12h3M16 12h.01" },
  document: { name: "Document", icon: "M7 3h7l4 4v14H7zM14 3v4h4M10 12h5M10 16h5" },
  data: { name: "Data", icon: "M4 20h16M7 20v-6M12 20V6M17 20v-9" },
  other: { name: "Project", icon: "M12 3l8 4.5v9L12 21l-8-4.5v-9zM4 7.5l8 4.5 8-4.5M12 12v9" },
};

const KIND_WORDS = [
  ["game", /\b(game|quiz|puzzle|score|player|level)s?\b/i],
  ["website", /\b(website|web ?page|landing page|site|blog|portfolio)s?\b/i],
  ["data", /\b(chart|graph|dashboard|spreadsheet|numbers|stats|tracker|budget)s?\b/i],
  ["document", /\b(document|doc|report|plan|letter|notes|invite|invitation|list)s?\b/i],
  ["app", /\b(app|rota|tool|calculator|timer|planner|reminder)s?\b/i],
];

// A quiet tint for a project's icon: greys with a little colour in them. It is picked from the
// project's name, so each project looks picked at random and keeps its tint between visits.
export const TINTS = ["#9aa7b4", "#b0a595", "#93a89c", "#aa9fb0", "#b3aa8e", "#8ea5a8", "#b09a9a", "#a3a3a3"];
export function tintOf(title) {
  let sum = 0;
  for (const letter of title) sum = (sum * 31 + letter.codePointAt(0)) % 9973;
  return TINTS[sum % TINTS.length];
}

// The kind of a project, from the words that describe it. Plain rules, checked in order.
export function kindOf(words) {
  for (const [kind, pattern] of KIND_WORDS) if (pattern.test(words)) return kind;
  return "other";
}

// A project's newest version number. Version 1 is the first build, and each patch adds one.
export function currentVersion(project) {
  return project.versions.length;
}

export const HEMI_EXAMPLE = [
  { from: "you", text: "Build what we just talked about, and work out who came up with what." },
  {
    from: "hemi",
    text: "The group settled on a snack rota app. I started it as a project, and you can open it on the left. The first version covers:",
    list: ["Adding the team by name", "A weekly rota that goes round in order", "A tick when the snacks turned up"],
  },
  { from: "hemi", text: "Sana's idea of swapping weeks came later, so I added it as version 2." },
];

export const PROJECTS = [
  {
    id: "snacks",
    title: "Snack rota",
    about: "An app that shows whose turn it is to bring snacks to practice.",
    status: "Working",
    versions: [
      "The first bare-bones build: names, a weekly rota and a tick.",
      "Added swapping weeks when both people say yes. From Sana.",
      "Working on it now: the rota on one screen for a phone.",
    ],
    turns: [
      {
        from: "hemi",
        text: "Who thought of what:",
        list: [
          "A rota that shows who is up this week. From Eli, after Noor described the problem.",
          "Adding the team by name. From Wren.",
          "Swapping weeks when both say yes. From Sana.",
          "Left out: text reminders. From Jo, who agreed to drop it.",
        ],
      },
    ],
  },
  {
    id: "trip",
    title: "Team trip page",
    about: "A website with the plan for the away match: times, lifts and what to bring.",
    status: "Needs you",
    versions: ["The first bare-bones build: one page with the day's times and a lifts list."],
    turns: [
      { from: "hemi", text: "Two names fit what the group said. Which one goes at the top of the page?", choices: ["Away Day", "The Road Trip"] },
    ],
  },
  {
    id: "quiz",
    title: "Quiz night",
    about: "A quiz game for the end of season party, with a score for each table.",
    status: "Done",
    versions: [
      "The first bare-bones build: ten questions and a score.",
      "Added a score for each table. From Wren.",
      "Added a tie-break round. From Noor.",
      "Fixed the timer starting early.",
    ],
    turns: [{ from: "hemi", text: "Finished. Nobody has added an idea since version 4." }],
  },
];
