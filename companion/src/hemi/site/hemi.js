// The page for Hemi's site. It keeps what it shows in this tab only, and saves nothing.
"use strict";

const $ = (id) => document.getElementById(id);
const app = $("app");
const stream = $("stream");
const turns = $("turns");
const preview = $("preview");
const alertBox = $("alert");
const mic = $("mic");
const agree = $("agree");

const key = document.querySelector('meta[name="hemi-key"]').content;

// Talks to the Hemi program on this computer. `window.hemiDemo` replaces it in the preview.
const server = {
  connect(receive, lost) {
    const events = new EventSource(`events?key=${encodeURIComponent(key)}`);
    events.onmessage = (event) => receive(JSON.parse(event.data));
    events.onerror = lost;
  },
  async post(path, body) {
    const response = await fetch(path, {
      method: "POST",
      headers: { "X-Hemi-Key": key, "Content-Type": "application/json" },
      body: JSON.stringify(body ?? {}),
    });
    if (!response.ok) throw new Error(await response.text());
  },
  start() { return this.post("api/start", { everyone_agreed: true }); },
  stop() { return this.post("api/stop"); },
};
const hemi = window.hemiDemo ?? server;

const clock = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
let currentConversation = null;
let conversationCount = 0;

function setState(state) {
  app.dataset.state = state;
  const listening = state === "listening";
  $("status-text").textContent =
    { idle: "Not listening", starting: "Waking up", listening: "Listening" }[state];
  $("mic-label").textContent = listening ? "Stop" : state === "starting" ? "Waking up" : "Start listening";
  mic.setAttribute("aria-pressed", String(listening));
  mic.disabled = state === "starting";
  if (state !== "listening") showPreview("");
  if (state === "listening") tell("");
}

function tell(text, notice = false) {
  alertBox.textContent = text;
  alertBox.hidden = !text;
  alertBox.classList.toggle("is-notice", notice);
}

function showPreview(text) {
  preview.textContent = text ? `${text} …` : "";
  preview.hidden = !text;
  if (text) stayAtBottom(true);
}

let pinned = true;
stream.addEventListener("scroll", () => {
  pinned = stream.scrollHeight - stream.scrollTop - stream.clientHeight < 80;
});
function stayAtBottom(wasPinned) {
  if (wasPinned) stream.scrollTop = stream.scrollHeight;
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function startConversation(id, at, firstWords) {
  currentConversation = id;
  conversationCount += 1;
  const anchor = `conversation-${conversationCount}`;
  if (conversationCount > 1) {
    turns.append(element("li", "break", `New conversation, ${clock.format(at)}`));
  }
  const button = element("button");
  button.type = "button";
  button.append(element("span", "", firstWords), element("small", "", clock.format(at)));
  button.addEventListener("click", () => {
    document.getElementById(anchor)?.scrollIntoView({ block: "start", behavior: "smooth" });
    app.classList.remove("menu-open");
  });
  const item = element("li");
  item.append(button);
  $("conversations").prepend(item);
  $("no-conversations").hidden = true;
  return anchor;
}

// When Hemi is not sure whose voice it is, it names nobody rather than guess.
function nameTurn(turn, speaker) {
  turn.querySelector(".turn-name").textContent = speaker || "Someone";
  turn.querySelector(".turn-badge").textContent = speaker ? speaker.slice(0, 1).toUpperCase() : "?";
}

// Names shown live are early guesses. The settled ones arrive when the conversation ends.
function settleName(message) {
  for (const turn of turns.children) {
    if (turn.dataset.utterance === message.id) nameTurn(turn, message.speaker);
  }
}

function addTurn(message) {
  const wasPinned = pinned;
  const at = new Date(message.at);
  const turn = element("li", "turn");
  if (message.conversation !== currentConversation) {
    turn.id = startConversation(message.conversation, at, message.text);
  }
  const who = element("div", "turn-who");
  const time = element("time", "", clock.format(at));
  time.dateTime = message.at;
  who.append(element("span", "turn-name"), time);
  turn.append(element("div", "turn-badge"), who, element("p", "turn-text", message.text));
  turn.dataset.utterance = message.id;
  nameTurn(turn, message.speaker);
  turns.append(turn);
  stream.classList.add("has-turns");
  showPreview("");
  stayAtBottom(wasPinned);
}

function receive(message) {
  switch (message.type) {
    case "state": setState(message.state); break;
    case "preview": showPreview(message.text); break;
    case "heard": addTurn(message); break;
    case "named": settleName(message); break;
    case "ended": currentConversation = null; break;
    case "notice": tell(message.text, true); break;
    case "error": tell(message.text); break;
  }
}

mic.addEventListener("click", () => {
  if (app.dataset.state === "listening") {
    hemi.stop().catch(() => tell("Hemi did not answer. Is it still open in Terminal?"));
  } else {
    agree.showModal();
  }
});

agree.addEventListener("close", () => {
  if (agree.returnValue !== "yes") return;
  agree.returnValue = "";
  setState("starting");
  hemi.start().catch(() => {
    setState("idle");
    tell("Hemi did not answer. Is it still open in Terminal?");
  });
});

$("composer").addEventListener("submit", (event) => event.preventDefault());

$("clear").addEventListener("click", () => {
  turns.replaceChildren();
  $("conversations").replaceChildren();
  $("no-conversations").hidden = false;
  stream.classList.remove("has-turns");
  currentConversation = null;
  conversationCount = 0;
  showPreview("");
  tell("");
  app.classList.remove("menu-open");
});

$("open-side").addEventListener("click", () => app.classList.add("menu-open"));
$("close-side").addEventListener("click", () => app.classList.remove("menu-open"));
$("scrim").addEventListener("click", () => app.classList.remove("menu-open"));

hemi.connect(receive, () => {
  setState("idle");
  tell("This page lost touch with Hemi. Open Hemi again, then reload this page.");
});
