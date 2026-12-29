// The page for Hemi's site. It keeps what it shows in this tab only, and saves nothing.
//
// The same page works two ways. Opened from the Hemi program on a computer, it talks to that
// program. Opened from the web, there is no program, so the browser itself does the listening.

const $ = (id) => document.getElementById(id);
const app = $("app");
const stream = $("stream");
const turns = $("turns");
const preview = $("preview");
const alertBox = $("alert");
const mic = $("mic");
const agree = $("agree");

const key = document.querySelector('meta[name="hemi-key"]').content;
// The Hemi program writes its key into the page. On the web the placeholder is still there.
const online = key.startsWith("{{");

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
  build(text) { return this.post("api/build", { text, speakers_agreed: true }); },
  answer(yes) { return this.post("api/answer", { yes }); },
  showApp(frame, number) { frame.src = `app/${number}`; },
  appLink(number) { return `app/${number}`; },
};
const hemi = window.hemiDemo ?? (online ? (await import("./browser.js")).transport : server);
// Online, the name at the top leads back to the page that introduces Hemi.
if (online && !window.hemiDemo) document.querySelector(".brand").href = "./";
const noAnswer = online
  ? "Hemi did not respond. Reload the page and try again."
  : "Hemi did not answer. Is it still open in Terminal?";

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
    case "build": setBuildState(message.state); break;
    case "offer": showOffer(message); break;
    case "version": showVersion(message); break;
    case "finished": if (!message.versions) hemiSays("Nothing was built. Hemi did not find a plan the group settled on."); break;
    case "error": tell(message.text); break;
  }
}

mic.addEventListener("click", () => {
  if (app.dataset.state === "listening") {
    hemi.stop().catch(() => tell(noAnswer));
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
    tell(noAnswer);
  });
});

// Building from a typed conversation

const ask = $("ask");
const send = $("send");
const agreeBuild = $("agree-build");
const EXAMPLE = `Noor: We keep forgetting whose turn it is to bring snacks to practice.
Eli: So a snack rota app. It shows who is up this week.
Wren: And you add the team by name.
Noor: Yes, names first, then it goes round in order.
Sana: Let people swap weeks if both say yes.
Eli: Swapping is good. And a tick when the snacks actually turned up.
Jo: Could it text everyone a reminder?
Wren: Too much for now. Leave reminders out.
Jo: Fine, no reminders.
Noor: So names, a weekly rota, swaps and a tick. That's the plan.
Sana: Agreed, build that.`;
let buildState = "idle";
let working = null;

function refreshSend() {
  send.disabled = buildState !== "idle" || !ask.value.trim();
}

if (hemi.canBuild === false) {
  // Building needs Claude, which the online version has no way to reach yet.
  ask.disabled = true;
  ask.placeholder = "Building apps from a conversation is not online yet. Listening is.";
  $("example").hidden = true;
  document.body.classList.add("is-online");
}

function fitAsk() {
  ask.style.height = "auto";
  ask.style.height = `${ask.scrollHeight}px`;
  refreshSend();
}
ask.addEventListener("input", fitAsk);
ask.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) $("composer").requestSubmit();
});

$("example").addEventListener("click", () => {
  ask.value = EXAMPLE;
  fitAsk();
  ask.focus();
});

function hemiTurn(className) {
  const wasPinned = pinned;
  const turn = element("li", `turn is-hemi ${className ?? ""}`);
  const badge = element("div", "turn-badge");
  badge.append($("hemi-face").content.cloneNode(true));
  const who = element("div", "turn-who");
  who.append(element("span", "", "Hemi"));
  const card = element("div", "card");
  turn.append(badge, who, card);
  turns.append(turn);
  stream.classList.add("has-turns");
  requestAnimationFrame(() => stayAtBottom(wasPinned));
  return card;
}

function hemiSays(text) {
  hemiTurn().append(element("p", "turn-text", text));
}

function setBuildState(state) {
  buildState = state;
  refreshSend();
  working?.closest(".turn").remove();
  working = null;
  const doing = {
    reading: "Reading the conversation…",
    building: "Building the app. This can take a few minutes…",
  }[state];
  if (doing) {
    working = hemiTurn("is-working");
    working.append(element("p", "turn-text", doing));
  }
}

function showTyped(text) {
  turns.append(element("li", "break", "A conversation you typed"));
  for (const line of text.split("\n")) {
    const colon = line.indexOf(":");
    if (!line.trim() || colon < 1) continue;
    const name = line.slice(0, colon).trim();
    const turn = element("li", "turn");
    const who = element("div", "turn-who");
    who.append(element("span", "turn-name", name));
    turn.append(
      element("div", "turn-badge", name.slice(0, 1).toUpperCase()),
      who,
      element("p", "turn-text", line.slice(colon + 1).trim()),
    );
    turns.append(turn);
  }
  stream.classList.add("has-turns");
  currentConversation = null;
  stream.scrollTop = stream.scrollHeight;
  pinned = true;
}

function list(items) {
  const ul = element("ul");
  for (const item of items) ul.append(element("li", "", item));
  return ul;
}

function showOffer(offer) {
  const card = hemiTurn();
  const lead = offer.kind === "rework"
    ? "The group changed what the app is for. Start again with this?"
    : `It sounds like the plan is ready, because ${offer.because}. Build this?`;
  const yes = element("button", "button button-main", "Build it");
  const no = element("button", "button", "Not now");
  const actions = element("div", "card-actions");
  actions.append(no, yes);
  const reply = (answer) => {
    yes.disabled = no.disabled = true;
    hemi.answer(answer).catch(() => tell("Hemi did not take that answer. The offer may have passed."));
  };
  yes.type = no.type = "button";
  yes.addEventListener("click", () => reply(true));
  no.addEventListener("click", () => reply(false));
  card.append(element("p", "turn-text", lead), list(offer.ideas), actions);
}

function people(names) {
  return names.join(", ");
}

function showVersion(version) {
  for (const old of turns.querySelectorAll(".app-frame")) {
    old.replaceWith(element("small", "", "A newer version is below."));
  }
  const card = hemiTurn();
  const frame = element("iframe", "app-frame");
  frame.title = version.title;
  hemi.showApp(frame, version.number);
  const open = element("a", "", "Open it full size");
  open.href = hemi.appLink(version.number);
  open.target = "_blank";
  open.rel = "noopener";
  const credits = element("details");
  credits.append(
    element("summary", "", "Who thought of what"),
    list(version.credits.map((credit) => {
      const built = credit.built_on_by.length ? ` Built on by ${people(credit.built_on_by)}.` : "";
      return `${credit.idea} From ${people(credit.raised_by)}.${built}`;
    })),
  );
  card.append(
    element("p", "turn-text", `Version ${version.number} is ready: ${version.title}`),
    frame,
    open,
    credits,
    element("small", "", `Kept in ${version.folder}`),
  );
}

$("composer").addEventListener("submit", (event) => {
  event.preventDefault();
  if (!send.disabled) agreeBuild.showModal();
});

agreeBuild.addEventListener("close", () => {
  if (agreeBuild.returnValue !== "yes") return;
  agreeBuild.returnValue = "";
  const text = ask.value;
  // Shown first, so that Hemi's replies land underneath it.
  showTyped(text);
  ask.value = "";
  fitAsk();
  hemi.build(text).catch(() => {
    ask.value = text;
    fitAsk();
    tell("Hemi could not start on that. Is it still open, and is another build running?");
  });
});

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
  setBuildState(buildState);
});

$("open-side").addEventListener("click", () => app.classList.add("menu-open"));
$("close-side").addEventListener("click", () => app.classList.remove("menu-open"));
$("scrim").addEventListener("click", () => app.classList.remove("menu-open"));

hemi.connect(receive, () => {
  setState("idle");
  tell("This page lost touch with Hemi. Open Hemi again, then reload this page.");
});
