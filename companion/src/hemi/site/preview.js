// Made-up content for talking to Hemi and for its Hemlings, which are a layout only for now.
// A Hemling is a helper that Hemi hands one piece of work to. Hans chose both names.
//
// No model is connected, so nothing here is a real reply. The page labels all of it as an
// example. The people and the app are invented, the same ones as the typed example.
export const NOT_CONNECTED =
  "I can't answer yet. Talking to me and my Hemlings is a preview of how Hemi will work, and nothing is connected yet. Listening works today: press Start listening.";

export const HEMI_EXAMPLE = [
  { from: "you", text: "Build what we just talked about, and work out who came up with what." },
  {
    from: "hemi",
    text: "The group settled on a snack rota app. I started three Hemlings, and each has its own conversation on the left:",
    list: [
      "Build the snack rota app",
      "Name the app",
      "List who thought of what",
    ],
  },
  { from: "hemi", text: "One of them needs you: the app has no name yet." },
];

export const HEMLINGS = [
  {
    id: "build",
    title: "Build the snack rota app",
    status: "Working",
    turns: [
      { from: "hemi", text: "Build a bare-bones version of the plan the group agreed on: names, a weekly rota, swaps and a tick. Leave reminders out." },
      {
        from: "hemling",
        text: "On it. Here is where I am:",
        steps: [
          ["done", "Read the conversation"],
          ["done", "Wrote the plan from what the group agreed"],
          ["doing", "Building version 1"],
          ["todo", "Check it works on a phone"],
        ],
      },
    ],
  },
  {
    id: "name",
    title: "Name the app",
    status: "Needs you",
    turns: [
      { from: "hemi", text: "Suggest a short name for the snack rota app." },
      { from: "hemling", text: "Two names fit what the group said. Which one do you want?", choices: ["Snack Turn", "Whose Snacks"] },
    ],
  },
  {
    id: "credit",
    title: "List who thought of what",
    status: "Done",
    turns: [
      { from: "hemi", text: "Go through the conversation and credit each idea to the person who raised it." },
      {
        from: "hemling",
        text: "Done. Four ideas made the plan, and one was left out:",
        list: [
          "A rota that shows who is up this week. From Eli, after Noor described the problem.",
          "Adding the team by name. From Wren.",
          "Swapping weeks when both say yes. From Sana.",
          "A tick when the snacks turned up. From Eli.",
          "Left out: text reminders. From Jo, who agreed to drop it.",
        ],
      },
    ],
  },
];
