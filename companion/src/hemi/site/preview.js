// Made-up content for the Orchestrator and its agents, which are a layout only for now.
//
// No model is connected, so nothing here is a real reply. The page labels all of it as an
// example. The people and the app are invented, the same ones as the typed example.
export const NOT_CONNECTED =
  "I can't answer yet. The Orchestrator and its agents are a preview of how Hemi will work, and nothing is connected to them. Listening works today: press Start listening.";

export const ORCHESTRATOR_EXAMPLE = [
  { from: "you", text: "Build what we just talked about, and work out who came up with what." },
  {
    from: "orchestrator",
    text: "The group settled on a snack rota app. I started three agents, and each has its own conversation on the left:",
    list: [
      "Build the snack rota app",
      "Name the app",
      "List who thought of what",
    ],
  },
  { from: "orchestrator", text: "One of them needs you: the app has no name yet." },
];

export const AGENTS = [
  {
    id: "build",
    title: "Build the snack rota app",
    status: "Working",
    turns: [
      { from: "orchestrator", text: "Build a bare-bones version of the plan the group agreed on: names, a weekly rota, swaps and a tick. Leave reminders out." },
      {
        from: "agent",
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
      { from: "orchestrator", text: "Suggest a short name for the snack rota app." },
      { from: "agent", text: "Two names fit what the group said. Which one do you want?", choices: ["Snack Turn", "Whose Snacks"] },
    ],
  },
  {
    id: "credit",
    title: "List who thought of what",
    status: "Done",
    turns: [
      { from: "orchestrator", text: "Go through the conversation and credit each idea to the person who raised it." },
      {
        from: "agent",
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
