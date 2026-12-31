// The example behind "Try an example" on the first screen: an invented talk with the summary,
// next steps and prompt Hemi would make of it. It is written here in full, so opening it uses no
// microphone, sends nothing and costs nothing. It never joins the person's own sessions. Home
// tells the same story.
const SAID = [
  "Okay so, nobody ever knows whose turn it is to cook. What if an app just told us?",
  "The names go round in order. Oh, and two people can swap if someone is busy.",
  "One screen, nothing fancy.",
  "I'll ask everyone tonight which days they can't cook. Then we try it for a week.",
];

export function exampleTalk(now = new Date()) {
  const at = (seconds) => new Date(now.getTime() + seconds * 1000).toISOString();
  return {
    id: "example",
    example: true,
    title: "Whose turn to cook",
    startedAt: at(0),
    turns: SAID.map((text, place) => ({ id: `example-${place}`, at: at(place * 7), speaker: "You", text })),
    notes: {
      title: "Whose turn to cook",
      summary: "You want a simple app that shows whose turn it is to cook, because nobody ever knows.",
      steps: [
        { text: "Ask everyone tonight which days they can't cook", by: "" },
        { text: "Try the app at home for a week", by: "" },
      ],
      decided: ["The names go round in order", "Two people can swap turns", "Everything on one screen"],
      open: [],
      points: [],
      project: null,
    },
    made: {
      prompt: `Build a small web app that shows whose turn it is to cook at home.

What it should do:
- Show whose turn it is today, in big letters.
- Go through the names in order, one person a day.
- Let two people swap turns when someone is busy.

Keep it to one simple screen that works on a phone.

Before you start, ask me who lives in the house and which days each person can't cook. Then build it, and tell me how to try it.`,
      page: "",
    },
  };
}
