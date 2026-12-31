// The page for Hemi's site. What it shows lives in this tab only, unless the visitor chooses to
// keep conversations in this browser (see library.js). It sends words nowhere by itself.
//
// The same page works two ways. Opened from the Hemi program on a computer, it talks to that
// program. Opened from the web, there is no program, so the browser itself does the listening.

import { KINDS, NOT_CONNECTED, PROJECTS, currentVersion, kindOf, tintOf } from "./projects.js";
import { chime, unlockChimes } from "./chime.js";
import {
  EFFORTS,
  EFFORT_NOTE,
  MODELS,
  MODES,
  MODE_NOTE,
  NOT_CONNECTED_YET,
  PARTNERS,
  PARTNER_NOTE,
  nameOfChoice,
  readChoices,
  saveChoices,
} from "./choices.js";
import { notesAsText, workOut } from "./notes.js";
import { Library, asText, fileName, handOff, matches, nameOf, readLines, titleFrom } from "./library.js";
import { GREETING, Mouth, answerTo } from "./talk.js";
import { tidied, tidy } from "./tidy.js";

const $ = (id) => document.getElementById(id);
const app = $("app");
const stream = $("stream");
const home = $("turns-home");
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
// The links at the top lead to the page that introduces Hemi. On the Mac there is no such
// page, so they are hidden there.
$("site-links").hidden = !online || Boolean(window.hemiDemo);
// After a pick in the sidebar on a phone, the sidebar slides away again.
const narrow = window.matchMedia("(max-width: 760px)");
function tuck() {
  if (!narrow.matches) return;
  app.dataset.side = "closed";
  $("open-side").setAttribute("aria-expanded", "false");
}
const noAnswer = online
  ? "Hemi did not respond. Reload the page and try again."
  : "Hemi did not answer. Is it still open in Terminal?";

const clock = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const day = new Intl.DateTimeFormat(undefined, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
const shortDay = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" });

function ownStorage() {
  try { return window.localStorage; } catch { return null; }
}
const library = new Library(hemi.canKeep ? ownStorage() : null);
const canKeep = hemi.canKeep === true && library.available;
const canBuild = hemi.canBuild !== false;
const canCloud = hemi.canCloud === true;

const title = $("title");
const titleEdit = $("title-edit");
let shown = null; // the conversation on screen, or null while a room is
let room = null; // Hemi's own chat or a project, while one is on screen
let live = null; // the conversation that what Hemi hears goes into
let liveKey = null;
const lists = new Map(); // conversation id -> the list that shows it

// While Hemi is getting ready or working, a playful word stands where "Thinking" would, and a
// new one comes every couple of seconds. Plain words still say what is happening wherever
// that matters: an error, a first download, what a build is doing.
const BUSY_WORDS = [
  "Bamboozling", "Discombobulating", "Noodling", "Percolating", "Pondering", "Finagling",
  "Combobulating", "Puttering", "Tinkering", "Mulling", "Perking up", "Hemming and hawing",
  "Blinking twice", "Lending an ear",
];
let lastBusy = -1;
function busyWord() {
  let pick = Math.floor(Math.random() * BUSY_WORDS.length);
  if (pick === lastBusy) pick = (pick + 1) % BUSY_WORDS.length;
  lastBusy = pick;
  return `${BUSY_WORDS[pick]}…`;
}
let busyTimer = 0;
function drawBusy() {
  const busy = app.dataset.state === "starting";
  $("busy").hidden = !busy;
  const showing = [...document.querySelectorAll(".busy-word"), ...(busy ? [$("busy")] : [])];
  clearInterval(busyTimer);
  if (!showing.length) return;
  for (const one of showing) if (!one.textContent) one.textContent = busyWord();
  busyTimer = setInterval(() => {
    const word = busyWord();
    for (const one of [...document.querySelectorAll(".busy-word"), $("busy")]) one.textContent = word;
  }, 2200);
}

// One shape changing into another: the circle, the typing box and the transcript box share
// a view-transition name, so the browser draws the change. Without that feature, with
// reduced motion, or when nothing changes shape, the change is immediate.
const still = matchMedia("(prefers-reduced-motion: reduce)");
function morph(change, moving = true) {
  const root = document.documentElement;
  // A change that arrives while another is still being drawn just happens.
  if (!moving || !document.startViewTransition || still.matches || root.classList.contains("morphing")) return change();
  root.classList.add("morphing");
  const drawn = document.startViewTransition(change);
  drawn.ready.catch(() => {});
  drawn.finished.finally(() => root.classList.remove("morphing"));
}

function setState(state) {
  // A soft chime says that listening has started, and a quieter one that it has stopped.
  const was = app.dataset.state;
  if (state === "listening" && was !== "listening") chime(talking ? "talk" : "listen");
  if (state === "idle" && was === "listening") chime("off");
  if (state !== "listening" || was !== "listening") stopping = false;
  if (state === "idle") { endTalk(); talking = false; }
  const listening = state === "listening";
  // On the opening screen the circle turns into the transcript box as soon as Hemi starts
  // getting ready, and back if listening stops before anything was heard.
  // The state itself changes at once; only the drawing waits for the change of shape, and
  // it reads the state as it is by then, so two quick changes cannot land out of order.
  app.dataset.state = state;
  morph(drawComposer, hearingWanted(state) !== !$("hearing").hidden);
  $("status-text").textContent =
    { idle: "Not listening", starting: "Waking up", listening: "Listening" }[state];
  const does = listening ? "Stop listening" : state === "starting" ? "Hemi is getting ready" : "Start listening";
  mic.setAttribute("aria-label", does);
  mic.title = does;
  mic.setAttribute("aria-pressed", String(listening));
  $("listen-big").setAttribute("aria-pressed", String(listening));
  $("listen-big").disabled = state === "starting";
  $("listen-big").setAttribute("aria-label", listening ? "Stop listening" : "Listen");
  $("listen-big").title = listening ? "Stop listening" : "Listen";
  drawBusy();
  mic.disabled = state === "starting";
  if (state !== "listening") showPreview("");
  if (state === "listening") tell("");
  if (state === "listening") heardVoices = [];
  if (state === "idle") { lastHeard = live ?? lastHeard; live = null; drawSide(); }
}

let fading = 0;
function tell(text, notice = false, brief = false) {
  clearTimeout(fading);
  alertBox.textContent = text;
  alertBox.hidden = !text;
  alertBox.classList.toggle("is-notice", notice);
  if (text && brief) fading = setTimeout(() => tell(""), 2500);
}

// The transcript box on the opening screen: what Hemi is doing, and the words it is in the
// middle of hearing. The first finished line opens the conversation itself.
const HEARING = { starting: "Getting ready", listening: "Listening" };
const HEARING_HINT = {
  starting: "Hemi is getting ready. The first time, it downloads its speech model, which can take a minute.",
  listening: "Start talking and the words appear here.",
};
const hearingWanted = (state) => state !== "idle";
const SPOKEN = "Hey, Hemi's listening. Say stop if you'd rather not.";
let spokeAt = 0;
let saying = false;
// Conversation mode: the person talks and Hemi answers out loud. `talking` is on from the
// press until listening has ended; `doing` is what Hemi is busy with in between.
const READY = $("welcome").querySelector("h1").textContent;
let talking = false;
let stopping = false; // Stop was pressed and Hemi is finishing the last sentence
let doing = "listening"; // or "thinking", or "speaking"
function talkWord(state) {
  if (state !== "listening") return HEARING[state] ?? "";
  return { listening: "Listening", thinking: thinkingWord, speaking: "Speaking" }[doing];
}
function drawHearing() {
  const state = app.dataset.state;
  const on = hearingWanted(state);
  $("hearing").hidden = !on;
  app.classList.toggle("is-hearing", on);
  $("hearing-state").textContent = talking ? talkWord(state) : saying && state !== "idle" ? SPOKEN : (HEARING[state] ?? "");
  // In Conversation the face stays on screen until the first words, and says what to do.
  $("welcome").querySelector("h1").textContent = !talking || !on ? READY
    : state === "starting" ? HEARING_HINT.starting : "Talk to me.";
  $("hearing-stop").disabled = state !== "listening";
  // Until the first line is finished, the transcript window says what is going on.
  const empty = on && !talking && !stream.classList.contains("has-turns");
  $("words-hint").hidden = !empty;
  $("words-hint").textContent = empty ? HEARING_HINT[state] : "";
}
$("hearing-stop").addEventListener("click", () => mic.click());

function showPreview(text) {
  if (text) hearingNow = Date.now();
  if (!$("hearing").hidden && !talking) $("hearing-state").textContent = text ? "Hearing speech" : HEARING[app.dataset.state] ?? "";
  // Words Hemi is in the middle of hearing show in the transcript window, also before the
  // first finished line has opened a conversation.
  const here = text && (shown ? shown === live : !stream.classList.contains("has-turns") && app.dataset.state !== "idle");
  preview.textContent = here ? `${text} …` : "";
  preview.hidden = !here;
  if (here) stayAtBottom(true);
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

function icon(path) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  const line = document.createElementNS("http://www.w3.org/2000/svg", "path");
  line.setAttribute("d", path);
  svg.append(line);
  return svg;
}

function tool(label, path, act) {
  const button = element("button", "icon-button turn-tool");
  button.type = "button";
  button.title = label;
  button.setAttribute("aria-label", label);
  button.append(icon(path));
  button.addEventListener("click", act);
  return button;
}

// Asks a yes or no question in the page's own dialog.
function confirm(title, text, yes) {
  const dialog = $("confirm");
  $("confirm-title").textContent = title;
  $("confirm-text").textContent = text;
  $("confirm-yes").textContent = yes;
  dialog.returnValue = "";
  dialog.showModal();
  $("confirm-no").focus();
  return new Promise((resolve) => {
    dialog.addEventListener("close", () => resolve(dialog.returnValue === "yes"), { once: true });
  });
}

// Conversations

function changed(conversation) {
  if (conversation === shown) drawWork();
  if (conversation.kept) {
    library.save();
    if (library.failed) tell("This browser has no room left to keep sessions. Download the ones you need, then delete some.");
  }
  drawSide();
}

// Rooms: the chat with Hemi itself, and one for each project. They are a layout for now, hold
// example content and what the visitor types into them, and are never kept.
function makeRoom(title, tag, note) {
  const list = element("ol", "turns");
  if (note) list.append(element("li", "example-note", note));
  return { title, tag, list };
}
const chat = makeRoom("Hemi", "Preview", "");
const projects = PROJECTS.map((project) => {
  const made = makeRoom(project.title, `Version ${currentVersion(project)}`,
    "Example session. Nothing builds here yet, so this shows how one will look. The people and the session are made up.");
  made.kind = kindOf(`${project.title} ${project.about}`);
  made.status = project.status;
  const about = hemiCard(made.list, "", "Hemi");
  about.append(element("p", "turn-text", `${KINDS[made.kind].name}. ${project.about}`), versionList(project));
  for (const turn of project.turns) sayInRoom(made, turn);
  return made;
});

// Every version of a project, newest first. Hemi numbers them itself: the first build is
// version 1 and each patch is the next one. Earlier ones stay, so there is a way back.
function versionList(project) {
  const versions = element("ul", "versions");
  const newest = currentVersion(project);
  project.versions.forEach((what, index) => {
    const number = index + 1;
    const item = element("li", number === newest ? "is-current" : "");
    item.append(element("b", "", `v${number}`), element("span", "", what));
    if (number !== newest) {
      const back = element("button", "link", "Go back to this");
      back.type = "button";
      back.addEventListener("click", previewOnly);
      item.append(back);
    }
    versions.prepend(item);
  });
  return versions;
}

function previewOnly() {
  tell("This is an example. Building is not connected yet.", true, true);
}

function sayInRoom(to, turn) {
  if (turn.from === "you") {
    const item = element("li", "turn");
    const who = element("div", "turn-who");
    who.append(element("span", "", "You"));
    item.append(element("div", "turn-badge", "Y"), who, element("p", "turn-text", turn.text));
    to.list.append(item);
    return;
  }
  const card = hemiCard(to.list, "", "Hemi");
  card.append(element("p", "turn-text", turn.text));
  if (turn.list) card.append(list(turn.list));
  if (turn.steps) {
    const steps = element("ul", "steps");
    for (const [state, text] of turn.steps) {
      const step = element("li", state);
      step.append(element("b", "", { done: "✓", doing: "✱", todo: "○" }[state]), element("span", "", text));
      steps.append(step);
    }
    card.append(steps);
  }
  if (turn.choices) {
    const actions = element("div", "card-actions");
    for (const choice of turn.choices) {
      const button = element("button", "button", choice);
      button.type = "button";
      button.addEventListener("click", previewOnly);
      actions.append(button);
    }
    card.append(actions);
  }
}

function showRoom(to) {
  leave();
  shown = null;
  room = to;
  home.replaceChildren(to.list);
  drawWork(true);
  stream.classList.toggle("has-turns", to.list.children.length > 0);
  title.textContent = to.title;
  title.disabled = true;
  title.removeAttribute("title");
  $("title-tag").textContent = to.tag;
  $("title-tag").hidden = false;
  // The chat with Hemi needs no title of its own: the name is in the top bar.
  document.querySelector(".bar").hidden = to === chat;
  $("title-edit").hidden = true;
  $("bar-actions").hidden = true;
  showPreview("");
  drawSide();
  drawComposer();
  stream.scrollTop = stream.scrollHeight;
  pinned = true;
}

// The voices of the session that just ended that Hemi can tell apart but has no name for,
// as browser.js reports them, and the session they belong to.
let heardVoices = [];
let lastHeard = null;
addEventListener("hemi-voices-heard", (event) => {
  heardVoices = Array.isArray(event.detail) ? event.detail : [];
  if (shown) drawWork();
});
// Once a person is remembered under a name, their lines in that session carry it.
addEventListener("hemi-voice-named", (event) => {
  const { speaker, name } = event.detail ?? {};
  if (!lastHeard || !speaker || !name) return;
  const theirs = lastHeard.turns.filter((turn) => turn.speaker === speaker && !turn.renamed);
  for (const turn of theirs) turn.speaker = name;
  redrawNames(lastHeard, theirs);
  changed(lastHeard);
});

// Beside the transcript is a second window, kept up to date as lines arrive: what Hemi
// works out from the conversation, and a bare-bones first version made of the ideas someone
// backed. Both come from plain rules in notes.js, on the device.
const STANDING = { agreed: "Backed", open: "Not taken up yet", dropped: "Dropped" };
function ideaRow(idea) {
  const row = element("li", `idea is-${idea.standing}`);
  const go = element("button", "idea-text", idea.text);
  go.type = "button";
  go.title = "Show this line in the transcript";
  go.addEventListener("click", () => {
    const line = home.querySelector(`[data-turn="${idea.turn}"]`);
    line?.scrollIntoView({ block: "center" });
    line?.classList.add("is-found");
    setTimeout(() => line?.classList.remove("is-found"), 1600);
  });
  const who = idea.backedBy ? `Raised by ${idea.by}, backed by ${idea.backedBy}` : `Raised by ${idea.by}`;
  row.append(element("small", "chip", STANDING[idea.standing]), go, element("small", "idea-who", who));
  return row;
}
function drawWork(away = false) {
  const on = !away && Boolean(shown);
  if (!on) {
    $("work").replaceChildren(element("p", "pane-hint", "What Hemi works out from the session appears here."));
    $("sketch").replaceChildren();
    return;
  }
  const notes = workOut(shown.turns);
  const backed = notes.ideas.filter((idea) => idea.standing === "agreed");
  const waiting = notes.ideas.filter((idea) => idea.standing === "open");

  const work = [element("p", "work-note", "Worked out on this device by simple rules, with no AI model, so it can miss things. The transcript is the record.")];
  work.push(element("h2", "", "The idea"), element("p", notes.about ? "work-about" : "work-none", notes.about || "No idea heard yet. Hemi listens for words like “what if” and “we could”."));
  if (notes.ideas.length) {
    const list = element("ul", "ideas");
    list.append(...notes.ideas.map(ideaRow));
    work.push(element("h2", "", "Ideas, and who raised them"), list);
  }
  if (notes.questions.length) {
    const list = element("ul", "ideas");
    list.append(...notes.questions.map((one) => {
      const row = element("li", "idea");
      row.append(element("span", "idea-text", one.text), element("small", "idea-who", `Asked by ${one.by}`));
      return row;
    }));
    work.push(element("h2", "", "No answer yet"), list);
  }
  if (notes.ideas.length) work.push(element("p", "work-state", notes.settled ? "It sounds settled." : shown === live ? "Still being worked out." : ""));
  // People Hemi told apart in the session that just ended and has no name for. Remembering
  // one is that person's choice, asked in the Voices dialog; nothing is kept from here.
  if (shown === lastHeard && shown !== live && heardVoices.length) {
    const list = element("ul", "ideas");
    list.append(...heardVoices.map((voice) => {
      const row = element("li", "idea");
      const go = element("button", "button button-small", `Remember ${voice.speaker}`);
      go.type = "button";
      go.addEventListener("click", () => openVoices(voice.speaker));
      row.append(element("span", "idea-text", voice.speaker), element("small", "idea-who", `Spoke for about ${Math.round(voice.seconds)} seconds`), go);
      return row;
    }));
    // First in the window: it is the one thing here that goes away, when listening starts again.
    work.unshift(
      element("h2", "", "People Hemi can remember"),
      element("p", "work-note", "Only with that person's yes. Hemi then knows their voice in later sessions, on this device."),
      list,
    );
  }
  $("work").replaceChildren(...work);

  const card = element("div", "sketch-card");
  card.append(element("b", "sketch-title", shown.title), element("p", "sketch-about", notes.about || "Waiting for the idea."));
  const rows = element("ul", "sketch-rows");
  rows.append(
    // The idea itself is the card's first line, so it is not repeated as a row.
    ...backed.filter((idea) => idea.turn !== notes.aboutTurn).map((idea) => element("li", "", idea.text)),
    ...waiting.filter((idea) => idea.turn !== notes.aboutTurn).map((idea) => element("li", "is-waiting", idea.text)),
  );
  if (rows.children.length) card.append(rows);
  const partner = nameOfChoice(PARTNERS, choices.partner);
  const pass = element("button", "button button-main", `Hand off to ${partner}`);
  pass.type = "button";
  pass.addEventListener("click", () => $("hand-off").click());
  $("sketch").replaceChildren(
    element("h2", "", "First version"),
    card,
    element("p", "work-note", "A sketch from what was said, not a working app. Solid rows are ideas someone backed; dashed rows are still open. Your AI builds the real one."),
    element("h2", "", "Prompt"),
    element("pre", "prompt-peek", shown.turns.length ? handOff(shown, (at) => day.format(at), (at) => clock.format(at), notesAsText(notes)).slice(0, 420) : "The prompt is written from the transcript once there are words."),
    element("p", "work-note", `Hemi writes this for the AI you use. Nothing is sent: Hand off shows all of it, and you copy it to ${partner} once the people who spoke agree.`),
    pass,
  );
}
// An empty conversation that was opened and left is not worth listing.
function leave() {
  if (shown && !shown.turns.length && shown !== live && shown !== buildHome) {
    lists.delete(shown.id);
    library.remove(shown);
  }
}

function startConversation(at) {
  const conversation = library.start(at);
  show(conversation);
  return conversation;
}

function listFor(conversation) {
  let list = lists.get(conversation.id);
  if (!list) {
    list = element("ol", "turns");
    for (const turn of conversation.turns) list.append(drawTurn(conversation, turn));
    lists.set(conversation.id, list);
  }
  return list;
}

function show(conversation) {
  if (!conversation) return showRoom(chat);
  if (conversation !== shown) leave();
  shown = conversation;
  room = null;
  home.replaceChildren(listFor(conversation));
  stream.classList.add("has-turns");
  drawWork();
  title.textContent = conversation.title;
  title.disabled = false;
  title.title = "Rename this session";
  title.hidden = false;
  document.querySelector(".bar").hidden = false;
  $("title-tag").hidden = true;
  $("title-edit").hidden = true;
  $("bar-actions").hidden = false;
  drawSave();
  showPreview("");
  drawSide();
  drawComposer();
  stream.scrollTop = stream.scrollHeight;
  pinned = true;
}

function drawSide() {
  const query = $("search").value;
  const all = [...library.conversations].sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  const found = all.filter((conversation) => matches(conversation, query));
  const today = new Date().toDateString();
  $("conversations").replaceChildren(...found.map((conversation) => {
    const button = element("button");
    button.type = "button";
    const began = new Date(conversation.startedAt);
    const when = began.toDateString() === today ? clock.format(began) : shortDay.format(began);
    const title = element("span", "", conversation.title);
    if (conversation === live) title.prepend(element("i", "live-dot"));
    button.append(title, element("small", "", when));
    if (conversation === shown) button.setAttribute("aria-current", "true");
    button.addEventListener("click", () => {
      show(conversation);
      tuck();
    });
    const item = element("li");
    item.append(button);
    return item;
  }));
  $("clear").toggleAttribute("aria-current", room === chat);
  $("project-name").textContent = projects.includes(room) ? room.title : shown ? shown.title : "Session";
  $("projects").replaceChildren(...projects.map((project) => {
    const button = element("button");
    button.type = "button";
    button.title = `${KINDS[project.kind].name}, ${project.status.toLowerCase()}`;
    const sign = icon(KINDS[project.kind].icon);
    sign.style.color = tintOf(project.title);
    button.append(sign, element("span", "", project.title));
    if (project === room) button.setAttribute("aria-current", "true");
    button.addEventListener("click", () => {
      showRoom(project);
      tuck();
    });
    const item = element("li");
    item.append(button);
    return item;
  }));
  $("search").hidden = all.length < 4 && !query;
  const none = $("no-conversations");
  none.hidden = found.length > 0;
  none.textContent = all.length
    ? "No session has those words."
    : "Each time Hemi listens is a session, with its transcript, its prompt and a first version. They appear here.";
  // Say plainly when what is listed will be forgotten, and where to change that.
  $("not-kept").hidden = !all.some((conversation) => !conversation.kept) || library.keeping || !canKeep;
}
$("search").addEventListener("input", drawSide);

// While a conversation is live a name is a guess, and Hemi may change its mind about an
// earlier line. These are the lines whose name is not settled yet. They are marked on screen
// and never stored that way: the mark belongs to this moment, not to the words.
const unsure = new WeakSet();

// When Hemi is not sure whose voice it is, it names nobody rather than guess.
function nameTurn(item, turn) {
  const name = nameOf(turn);
  const label = item.querySelector(".turn-name");
  // A name that changes while people watch is shown changing, so the correction is seen.
  if (label.textContent && label.textContent !== name) {
    label.classList.remove("name-changed");
    void label.offsetWidth;
    label.classList.add("name-changed");
  }
  label.textContent = name;
  label.classList.toggle("is-guess", unsure.has(turn) && !turn.renamed);
  item.querySelector(".turn-badge").textContent = turn.speaker ? turn.speaker.slice(0, 1).toUpperCase() : turn.note ? "✎" : "?";
}

function drawTurn(conversation, turn) {
  const at = new Date(turn.at);
  const item = element("li", "turn");
  item.dataset.turn = turn.id;
  const who = element("div", "turn-who");
  const name = element("button", "turn-name");
  name.type = "button";
  name.title = "Say who this was";
  name.addEventListener("click", () => askWho(conversation, turn));
  const time = element("time", "", clock.format(at));
  time.dateTime = turn.at;
  const words = element("p", "turn-text", turn.text);
  const tools = element("span", "turn-tools");
  tools.append(
    tool("Fix this line", "M4 20h4L19 9l-4-4L4 16zM13 7l4 4", () => fixLine(conversation, turn, item)),
    tool("Delete this line", "M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13", () => deleteLine(conversation, turn, item)),
  );
  who.append(name, time, tools);
  item.append(element("div", "turn-badge"), who, words);
  nameTurn(item, turn);
  return item;
}

function addLine(conversation, line) {
  const wasPinned = pinned;
  const turn = {
    id: crypto.randomUUID(), at: line.at, speaker: line.speaker ?? "", text: line.text,
    note: line.note === true, utterance: line.utterance,
  };
  if (!conversation.turns.length && !conversation.named) {
    conversation.title = titleFrom(turn.text);
    if (conversation === shown) show(conversation);
  }
  conversation.turns.push(turn);
  lists.get(conversation.id)?.append(drawTurn(conversation, turn));
  if (conversation === shown) stayAtBottom(wasPinned);
  return turn;
}

function hear(message) {
  // Stop is looked for first: it must work even in the seconds after Hemi spoke.
  if (SAID_STOP.test(message.text.trim()) && app.dataset.state === "listening") {
    stopping = true;
    if (talking) endTalk();
    hemi.stop().catch(() => tell(noAnswer));
    tell("Someone said stop, so Hemi stopped listening.", true);
  } else if (talking ? mouth.isOwn(message.text, Date.parse(message.at)) : ownVoice(message.text)) {
    return;
  }
  // Like a recorder: everything from one press of the button to the next is one session,
  // however long the pauses for thought in between.
  if (!live) live = startConversation(new Date(message.at));
  liveKey = message.conversation;
  if (talking) return talkHeard(message);
  const turn = addLine(live, { at: message.at, speaker: message.speaker, text: message.text, utterance: message.id });
  if (message.guess) {
    unsure.add(turn);
    redrawNames(live, [turn]);
  }
  showPreview("");
  changed(live);
}

// Names shown live are early guesses. The settled ones arrive when the conversation ends.
function settleName(message) {
  for (const conversation of library.conversations) {
    const turn = conversation.turns.find((other) => other.utterance === message.id);
    if (!turn || turn.renamed) continue;
    turn.speaker = message.speaker ?? "";
    // The same message arrives during the conversation, still a guess, and once at its end.
    if (message.guess) unsure.add(turn);
    else unsure.delete(turn);
    redrawNames(conversation, [turn]);
    changed(conversation);
  }
}

function redrawNames(conversation, turns) {
  const list = lists.get(conversation.id);
  if (!list) return;
  for (const turn of turns) {
    const item = [...list.children].find((child) => child.dataset.turn === turn.id);
    if (item) nameTurn(item, turn);
  }
}

// Fixing what Hemi wrote

function knownNames(conversation) {
  const names = new Set();
  for (const turn of conversation.turns) if (turn.speaker) names.add(turn.speaker);
  for (const other of library.conversations) {
    for (const turn of other.turns) if (turn.speaker && names.size < 12) names.add(turn.speaker);
  }
  return [...names];
}

function askWho(conversation, turn) {
  const dialog = $("who");
  const field = $("who-name");
  field.value = turn.speaker;
  const same = turn.speaker
    ? conversation.turns.filter((other) => other.speaker === turn.speaker && other.note === turn.note)
    : [turn];
  $("who-all-row").hidden = same.length < 2;
  $("who-all").checked = same.length > 1;
  $("who-all-text").textContent = `Change all ${same.length} lines from ${turn.speaker}`;
  $("who-known").replaceChildren(...knownNames(conversation).map((name) => {
    const chip = element("button", "chip", name);
    chip.type = "button";
    chip.addEventListener("click", () => { field.value = name; field.focus(); });
    return chip;
  }));
  dialog.returnValue = "";
  dialog.showModal();
  field.select();
  dialog.addEventListener("close", () => {
    if (dialog.returnValue !== "yes") return;
    const targets = $("who-all").checked && same.length > 1 ? same : [turn];
    for (const target of targets) {
      target.speaker = field.value.trim();
      target.renamed = true;
      if (target.speaker) target.note = false;
    }
    redrawNames(conversation, targets);
    changed(conversation);
  }, { once: true });
}

function fixLine(conversation, turn, item) {
  const words = item.querySelector(".turn-text");
  if (!words) return;
  const box = element("textarea", "turn-edit");
  box.value = turn.text;
  box.setAttribute("aria-label", "Fix this line");
  let done = false;
  const finish = (save) => {
    if (done) return;
    done = true;
    const fixed = box.value.trim();
    if (save && fixed && fixed !== turn.text) {
      turn.text = fixed;
      if (conversation.turns[0] === turn && !conversation.named) {
        conversation.title = titleFrom(fixed);
        if (conversation === shown) $("title").textContent = conversation.title;
      }
      changed(conversation);
    }
    words.textContent = turn.text;
    box.replaceWith(words);
  };
  box.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); finish(true); }
    if (event.key === "Escape") finish(false);
  });
  box.addEventListener("blur", () => finish(true));
  box.addEventListener("input", () => { box.style.height = "auto"; box.style.height = `${box.scrollHeight}px`; });
  words.replaceWith(box);
  box.style.height = `${box.scrollHeight}px`;
  box.focus();
}

async function deleteLine(conversation, turn, item) {
  if (!await confirm("Delete this line?", `"${titleFrom(turn.text)}" will be gone for good.`, "Delete it")) return;
  conversation.turns = conversation.turns.filter((other) => other !== turn);
  item.remove();
  // The name came from the first line, so it must not outlive it.
  if (!conversation.named) {
    conversation.title = conversation.turns.length ? titleFrom(conversation.turns[0].text) : "New session";
    if (conversation === shown) show(conversation);
  }
  changed(conversation);
}

title.addEventListener("click", () => {
  if (!shown) return;
  titleEdit.value = shown.title;
  title.hidden = true;
  titleEdit.hidden = false;
  titleEdit.select();
});
function renameShown(save) {
  if (titleEdit.hidden) return;
  const name = titleEdit.value.trim();
  titleEdit.hidden = true;
  if (!shown) return;
  title.hidden = false;
  if (save && name && name !== shown.title) {
    shown.title = name;
    shown.named = true;
    changed(shown);
  }
  show(shown);
}
titleEdit.addEventListener("keydown", (event) => {
  if (event.key === "Enter") renameShown(true);
  if (event.key === "Escape") renameShown(false);
});
titleEdit.addEventListener("blur", () => renameShown(true));

const written = () => asText(shown, (at) => day.format(at), (at) => clock.format(at));

$("copy").addEventListener("click", async () => {
  if (!shown) return;
  try {
    await navigator.clipboard.writeText(written());
    tell("Copied. Paste it anywhere.", true, true);
  } catch {
    tell("This browser did not let Hemi copy. Use Download instead.");
  }
});

// Handing off: the conversation becomes a prompt for whichever AI the person uses. Hemi sends
// nothing. The person copies the prompt and pastes it, after saying the speakers agreed.
const hand = $("hand");
const handAgreed = $("hand-agreed");
const handTidy = $("hand-tidy");
// Hemi's AI is on the website only: the program on a computer and the iPhone app have no server.
const canTidy = (online && !window.hemiDemo) || window.hemiDemo?.canTidy === true;
let tidying = false;
function drawHandOff() {
  handTidy.disabled = !handAgreed.checked || tidying;
  for (const go of hand.querySelectorAll(".hand-go")) {
    if (go.tagName === "A") go.setAttribute("aria-disabled", String(!handAgreed.checked));
    else go.disabled = !handAgreed.checked;
    if (go.tagName === "A") go.tabIndex = handAgreed.checked ? 0 : -1;
  }
}
handAgreed.addEventListener("change", drawHandOff);

$("hand-off").addEventListener("click", () => {
  if (!shown) return;
  if (!shown.turns.length) return tell("There is nothing in this session to hand off yet.", true, true);
  $("hand-text").value = handOff(shown, (at) => day.format(at), (at) => clock.format(at), notesAsText(workOut(shown.turns)));
  handAgreed.checked = false;
  $("hand-done").hidden = true;
  $("hand-tidy-row").hidden = !canTidy;
  drawHandOff();
  hand.showModal();
  $("hand-text").scrollTop = 0;
});

// The one thing here that sends words: only on this press, and the line beside it says where.
handTidy.addEventListener("click", async () => {
  const conversation = shown;
  if (!conversation || tidying || !handAgreed.checked) return;
  const done = $("hand-done");
  tidying = true;
  drawHandOff();
  done.hidden = false;
  done.textContent = busyWord();
  const answer = await tidy(conversation);
  tidying = false;
  drawHandOff();
  // The dialog may have been closed, or another session opened, while Hemi's AI was writing.
  if (!hand.open || shown !== conversation) return;
  if (answer.prompt) {
    $("hand-text").value = tidied(answer.prompt, conversation, (at) => clock.format(at));
    $("hand-text").scrollTop = 0;
  }
  done.textContent = answer.problem ?? "Hemi's AI rewrote the top part. Read it before you use it: it can get things wrong.";
});

for (const go of hand.querySelectorAll(".hand-go")) {
  go.addEventListener("click", async (event) => {
    if (!handAgreed.checked) return event.preventDefault();
    const done = $("hand-done");
    done.hidden = false;
    try {
      await navigator.clipboard.writeText($("hand-text").value);
      done.textContent = go.tagName === "A" ? "Copied. Paste it into the chat that just opened." : "Copied. Paste it into your AI.";
    } catch {
      done.textContent = "This browser did not let Hemi copy. Select the prompt above and copy it yourself.";
    }
  });
}

// Saving one session afterwards, for someone who does not keep every session. Its words are
// written to this browser's storage and nowhere else, until the person deletes it.
function drawSave() {
  const save = $("save");
  const saved = Boolean(shown?.kept);
  save.hidden = !canKeep || !shown;
  save.disabled = saved;
  save.textContent = saved ? "Saved" : "Save";
  save.title = saved
    ? "This session is saved on this device until you delete it"
    : "Save this session on this device. If other people spoke, save it only if they are fine with that.";
}
$("save").addEventListener("click", () => {
  if (!shown || shown.kept) return;
  if (!shown.turns.length) return tell("There is nothing in this session to save yet.", true, true);
  if (!library.keepOne(shown)) return tell("This browser did not let Hemi save it. Private windows often block that. Download it instead.");
  drawSave();
  drawSide();
  drawKeeping();
  tell("Saved on this device only. It stays until you delete it.", true, true);
});

$("download").addEventListener("click", () => {
  if (!shown) return;
  const link = element("a");
  link.href = URL.createObjectURL(new Blob([written()], { type: "text/plain" }));
  link.download = fileName(shown);
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
});

$("delete").addEventListener("click", async () => {
  const conversation = shown;
  if (!conversation) return;
  const where = conversation.kept ? "It will be deleted from this device for good." : "It will be gone for good.";
  if (!await confirm("Delete this session?", where, "Delete it")) return;
  forgetConversation(conversation);
  library.remove(conversation);
  show(null);
});

function forgetConversation(conversation) {
  lists.delete(conversation.id);
  if (conversation === live) live = null;
  if (conversation === buildHome) buildHome = null;
}

// Keeping conversations on this device

const keep = $("keep");
// Words from the cloud: off unless the person turns it on. Then the sound of what is said
// goes to Cloudflare while Hemi listens, so every line that says where things stay must change.
const cloudSwitch = $("cloud");
const usesCloud = () => canCloud && hemi.cloud();
const TO_HEMIS_AI = " In Conversation, and when you press Tidy, the words go to Hemi's AI on Cloudflare, which keeps nothing.";
function drawKeeping() {
  keep.setAttribute("aria-checked", String(library.keeping));
  cloudSwitch.setAttribute("aria-checked", String(usesCloud()));
  if (usesCloud()) {
    $("side-foot").textContent = `While Hemi listens, the sound of what is said goes to Cloudflare, which turns it into words with Whisper and keeps nothing. ${
      library.keeping
        ? "The words of new sessions are kept in this browser, on this device only, until you delete them."
        : "The words are not kept, so closing this page forgets them."}`;
    if (canTalk) $("side-foot").textContent += TO_HEMIS_AI;
    if (!$("voices").hidden) $("side-foot").textContent += " A voice added under Voices stays on this device until you delete it.";
    $("agree-text").textContent = library.keeping
      ? "Hemi will hear everyone in the room, send the sound to Cloudflare to be turned into words, and keep the words on this device. Cloudflare keeps nothing. Start only if each person knows all of that and said yes."
      : "Hemi will hear everyone in the room and send the sound to Cloudflare to be turned into words. Cloudflare keeps nothing. Start only if each person knows both and said yes.";
    $("dock-note").textContent = "What Hemi hears goes to Cloudflare for its words, and is not kept there.";
    return;
  }
  $("side-foot").textContent = !canKeep
    ? "Sound and words stay on this device. Hemi saves nothing it hears, so closing this page forgets it."
    : library.keeping
      ? "Sound is never saved or sent. The words of new sessions are kept in this browser, on this device only, until you delete them."
      : "Sound and words stay on this device. The words are not kept, so closing this page forgets them.";
  // Both exceptions happen only on a press that says so.
  if (canTalk) $("side-foot").textContent += TO_HEMIS_AI;
  // A session saved by hand stays too.
  if (canKeep && !library.keeping && library.kept.length) $("side-foot").textContent += " Sessions you saved stay on this device until you delete them.";
  // A voice someone added is kept until it is deleted, so the note must not say nothing is.
  if (canKeep && !$("voices").hidden) $("side-foot").textContent += " A voice added under Voices stays on this device until you delete it.";
  $("agree-text").textContent = library.keeping
    ? "Hemi will hear everyone in the room and keep the words on this device. Start only if each person knows both and said yes."
    : "Hemi will hear everyone in the room. Start only if each person knows it is listening and said yes.";
  $("dock-note").textContent = canBuild
    ? "What Hemi hears stays on this device."
    : canTalk
      ? "What Hemi hears and what you type stay on this device, except in Conversation and Tidy."
      : "What Hemi hears and what you type stay on this device.";
}

cloudSwitch.addEventListener("click", async () => {
  if (app.dataset.state && app.dataset.state !== "idle") return tell("Stop listening first, then change this.");
  if (usesCloud()) {
    hemi.setCloud(false);
    tell("Words come from this device again. Nothing Hemi hears is sent anywhere.", true);
  } else {
    const yes = await confirm(
      "Get better words from the cloud?",
      "Hemi gets about half as many words wrong when Whisper, a speech model run by Cloudflare, writes them down. For that, the sound of what people say is sent to Cloudflare over the internet while Hemi listens. Cloudflare keeps nothing, and Hemi stores no sound there. Telling voices apart stays on this device. Words appear a few seconds after someone pauses. It is free up to a daily limit shared by everyone who uses Hemi, and after that Hemi uses this device again. Tell everyone before you start.",
      "Use the cloud",
    );
    if (yes) hemi.setCloud(true);
  }
  drawKeeping();
});
// The cloud stopped answering or its free day ran out, and Hemi went back to this device.
addEventListener("hemi-cloud", drawKeeping);

keep.addEventListener("click", async () => {
  if (!library.keeping) {
    const yes = await confirm(
      "Keep sessions on this device?",
      "From now on, the words of each new session are saved in this browser so you can open them later. They are not sent anywhere, and sound is never saved. Tell people before you start that Hemi keeps what is said.",
      "Keep them",
    );
    if (yes && !library.keep()) tell("This browser does not let Hemi keep anything. Private windows often block it.");
    // A conversation in progress began with nothing kept, so what is heard next starts a new one.
    if (yes) live = null;
  } else {
    const count = library.kept.length;
    const yes = await confirm(
      "Stop keeping sessions?",
      count
        ? `This also deletes the ${count === 1 ? "one session" : `${count} sessions`} kept on this device. Download any you need first.`
        : "Nothing has been kept yet, so nothing is deleted.",
      count ? "Stop and delete" : "Stop keeping",
    );
    if (yes) {
      for (const conversation of library.kept) forgetConversation(conversation);
      const gone = shown?.kept;
      library.forget();
      if (gone) show(null);
    }
  }
  drawKeeping();
  drawSide();
});

function receive(message) {
  switch (message.type) {
    case "state": setState(message.state); break;
    case "preview": showPreview(message.text); break;
    case "heard": hear(message); break;
    case "named": settleName(message); break;
    // A long silence ends a conversation for Hemi's ears. The session goes on until Stop.
    case "ended":
      liveKey = null;
      if (app.dataset.state !== "listening") { lastHeard = live ?? lastHeard; live = null; }
      drawSide();
      break;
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
    stopping = true;
    endTalk();
    hemi.stop().catch(() => tell(noAnswer));
  } else {
    begin();
  }
});

// Listening starts on one press. Hemi does not put a question on the screen each time: it
// makes its sound and says out loud that it is listening, so everyone nearby hears it and can
// say no. Two things still ask first, because more than hearing happens: sound going to the
// cloud, and words being kept. The very first time, the owner is reminded once to tell people.
const firstListen = $("first-listen");
function begin(pressed = true) {
  if (usesCloud() || library.keeping) return agree.showModal();
  // Without a press the browser will not open the microphone or speak, so a link asks for one.
  if (!choices.told || !pressed) return firstListen.showModal();
  startNow();
}
function startNow() {
  setState("starting");
  unlockChimes();
  announce();
  hemi.start().catch(() => {
    setState("idle");
    tell(noAnswer);
  });
}
agree.addEventListener("close", () => {
  const talk = talkAsked;
  talkAsked = false;
  if (agree.returnValue !== "yes") return;
  agree.returnValue = "";
  if (talk) startTalk();
  else startNow();
});
firstListen.addEventListener("close", () => {
  if (firstListen.returnValue !== "yes") return;
  firstListen.returnValue = "";
  choices.told = true;
  saveChoices(localStorage, choices);
  startNow();
});

// The line Hemi says when it starts. Only a voice that lives on this device says it, so the
// words go nowhere; without one the line is shown instead. It is said at the press, which
// phones require, and Hemi's own voice is kept out of the transcript.
const wordsOf = (text) => text.toLowerCase().replace(/[^a-z' ]/g, "").split(/\s+/).filter(Boolean);
function announce() {
  spokeAt = Date.now();
  // The same words are written under the record button while they are said.
  saying = true;
  setTimeout(() => { saying = false; drawHearing(); }, 6000);
  try {
    const voice = speechSynthesis.getVoices().find((one) => one.localService && one.lang.startsWith("en"));
    if (!voice) return;
    const line = new SpeechSynthesisUtterance(SPOKEN);
    line.voice = voice;
    line.lang = voice.lang;
    line.volume = 0.9;
    speechSynthesis.cancel();
    speechSynthesis.speak(line);
  } catch {
    // No speech on this device: the line stays on the screen.
  }
}
// A heard line that is Hemi's own voice: soon after it spoke, and mostly its own words.
function ownVoice(text) {
  if (Date.now() - spokeAt > 12000) return false;
  const said = wordsOf(text);
  // The ears may write the short forms out in full.
  const own = new Set([...wordsOf(SPOKEN), "hemi", "is", "you", "would"]);
  return said.length > 0 && said.filter((word) => own.has(word)).length >= said.length * 0.7;
}
// Anyone nearby can end the listening by saying so. This is the one thing overheard speech
// may do, because it only ever makes Hemi hear less.
const SAID_STOP = /^(hey |ok |okay )?(hemi[,.]? )?(please )?stop( listening| recording| it)?( please)?( hemi)?[.!]*$/i;

// Conversation: what the person says is asked of Hemi's AI, and the answer is said out loud.
const canTalk = (online && !window.hemiDemo) || window.hemiDemo?.canTalk === true;
const mouth = new Mouth(window.speechSynthesis, window.SpeechSynthesisUtterance);
// Some browsers fetch their list of voices only when first asked.
try { window.speechSynthesis?.getVoices(); } catch { /* no speech here: answers are shown */ }
let asking = null; // the question on its way to Hemi's AI, so it can be dropped
let unanswered = []; // what the person said since Hemi last answered
let hearingNow = 0; // when words last appeared that are not yet a finished line
let thinkingWord = "";
const TALK_NOTE =
  "In Conversation, what you say goes as words to Cloudflare, where Gemma, an open AI model from Google, answers. Nothing is kept there. Press the sound wave again to start.";

function setDoing(what) {
  doing = what;
  if (what === "thinking") thinkingWord = busyWord();
  drawHearing();
}
function beginTalk() {
  if (!canTalk) return notConnected();
  if (app.dataset.state !== "idle") return;
  // Hans wants no box here, so the first press says where the words go and the second starts.
  if (!choices.talked) {
    choices.talked = true;
    saveChoices(localStorage, choices);
    return tell(TALK_NOTE, true);
  }
  // Sound going to the cloud, or words being kept, is asked about here as it is for Listen.
  if (usesCloud() || library.keeping) {
    talkAsked = true;
    return agree.showModal();
  }
  startTalk();
}
let talkAsked = false;
function startTalk() {
  talking = true;
  live = null;
  unanswered = [];
  doing = "listening";
  tell("");
  // A new talk starts on the face, not under the session that was open.
  showRoom(chat);
  setState("starting");
  unlockChimes();
  sayOutLoud(GREETING);
  hemi.start().catch(() => {
    setState("idle");
    tell(noAnswer);
  });
}
function endTalk() {
  asking?.abort();
  asking = null;
  unanswered = [];
  mouth.hush();
  hemi.hold?.(false);
}
// Hemi's ears are closed while it speaks and for a moment after, until the room is quiet.
async function sayOutLoud(text) {
  hemi.hold?.(true);
  const turn = mouth.say(text);
  const mine = mouth.turn;
  await turn;
  if (mouth.turn !== mine) return;
  await new Promise((resolve) => setTimeout(resolve, 200));
  if (mouth.turn === mine) hemi.hold?.(false);
}
function talkHeard(message) {
  hearingNow = 0;
  const before = live.turns.map((turn) => ({ from: turn.speaker === "Hemi" ? "hemi" : "you", text: turn.text }));
  const named = message.known ? message.speaker : "You";
  addLine(live, { at: message.at, speaker: named, text: message.text });
  showPreview("");
  changed(live);
  // After Stop, the last sentence is still written down but no longer answered.
  if (app.dataset.state !== "listening" || stopping) return;
  answerLine(message.text, before);
}
async function answerLine(text, before) {
  // Someone who goes on talking gets one answer to all of it, not one to each piece.
  asking?.abort();
  mouth.hush();
  hemi.hold?.(false);
  const mine = new AbortController();
  asking = mine;
  const earlier = before.slice(0, before.length - unanswered.length);
  unanswered.push(text);
  setDoing("thinking");
  const answer = await answerTo(unanswered.join(" "), earlier, { signal: mine.signal });
  // Never talk over someone in the middle of a sentence. Its finished line asks again; if
  // none comes, it was only noise.
  while (asking === mine && Date.now() - hearingNow < 2500) await new Promise((resolve) => setTimeout(resolve, 150));
  if (asking !== mine || answer.dropped) return;
  asking = null;
  // A question that got no answer is not sent again with the next one.
  unanswered = [];
  if (answer.problem) tell(answer.text, true);
  else {
    addLine(live, { at: new Date().toISOString(), speaker: "Hemi", text: answer.text });
    changed(live);
  }
  setDoing("speaking");
  await sayOutLoud(answer.text);
  if (talking && !asking) setDoing("listening");
}

// Typing: a note or pasted conversation to add, and on the Mac a conversation to build from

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
let buildHome = null; // the conversation Hemi's build replies go under
let working = null;

function refreshSend() {
  send.disabled = (sending() === "build" && buildState !== "idle") || !ask.value.trim();
}

// What sending does depends on what is on screen. On the Mac, typed words are a conversation
// to build from. Online there is no building: in a conversation they are added to it, and in
// Hemi's chat or a project they get the answer that nothing is connected yet.
function sending() {
  if (room && room !== chat) return "preview";
  if (canBuild) return "build";
  return shown ? "note" : "preview";
}

// Whether Chat was pressed on the opening screen, which turns the circle into the typing box.
let chatOpen = false;
function drawComposer() {
  const how = sending();
  ask.placeholder = {
    build: "Type a conversation to build, like  Ana: what if it split the bill?",
    note: "Add a note, or paste a conversation like  Ana: what if it split the bill?",
    preview: room === chat ? "Message Hemi" : "Ask for a change. A preview: it is not connected yet.",
  }[how];
  // Once there is something on screen to answer, the box is one slim line that says Reply,
  // with a small reminder under it in place of the project menu.
  const turns = stream.classList.contains("has-turns");
  const slim = how !== "build" && turns;
  // On the opening screen the typing box stays away until Chat is pressed.
  const hearing = app.dataset.state !== "idle";
  app.classList.toggle("is-home", !turns && !chatOpen && !hearing);
  // A conversation, or listening that has not heard a line yet, is shown as two windows:
  // the transcript and what Hemi works out, with a line between them.
  // Not while talking with Hemi: then the talk itself has the whole width.
  const split = !(talking && hearing) && (Boolean(shown) || (hearing && !turns));
  app.classList.toggle("is-split", split);
  $("divide").hidden = !split;
  $("pane-work").hidden = !split;
  drawHearing();
  // Chat was pressed and nothing has been said yet: the box stands where the circle was.
  app.classList.toggle("is-fresh", !turns && chatOpen);
  $("composer").classList.toggle("is-slim", slim);
  $("project-button").hidden = slim;
  $("dock-ai").hidden = !slim;
  ask.rows = slim ? 1 : 2;
  if (slim) ask.placeholder = "Reply";
  const label = { build: "Build from this conversation", note: "Add to this conversation", preview: "Send" }[how];
  ask.labels[0].textContent = label;
  send.setAttribute("aria-label", label);
  refreshSend();
}

if (!canBuild) {
  $("example").hidden = true;
  document.body.classList.add("is-online");
}
$("keep-row").hidden = !canKeep;
$("cloud-row").hidden = !canCloud;

// Better ears: a larger speech model for computers, off unless the person chooses it. The
// setting lives in browser.js; the ears are fetched once per page, so a change waits for the
// next time the page is opened, and the page says so.
const earsChoice = window.hemiDemo ?? (online ? await import("./browser.js") : {});
const earsSwitch = $("ears");
$("ears-row").hidden = earsChoice.canBetterEars !== true;
if (earsChoice.canBetterEars === true) {
  earsSwitch.setAttribute("aria-checked", String(earsChoice.betterEars() === true));
  earsSwitch.addEventListener("click", () => {
    const on = earsSwitch.getAttribute("aria-checked") !== "true";
    earsChoice.setBetterEars(on);
    earsSwitch.setAttribute("aria-checked", String(on));
    tell(on
      ? "Better ears are on from the next time you open Hemi. The first time, they download 660 MB to this computer."
      : "Hemi goes back to its usual ears the next time you open it.");
  });
}

function fitAsk() {
  ask.style.height = "auto";
  ask.style.height = `${ask.scrollHeight}px`;
  refreshSend();
}
ask.addEventListener("input", fitAsk);
ask.addEventListener("keydown", (event) => {
  const plain = sending() !== "build" && !event.shiftKey && !event.isComposing;
  if (event.key === "Enter" && (event.metaKey || event.ctrlKey || plain)) {
    event.preventDefault();
    $("composer").requestSubmit();
  }
});

$("example").addEventListener("click", () => {
  ask.value = EXAMPLE;
  fitAsk();
  ask.focus();
});

function hemiCard(into, className, name) {
  const turn = element("li", `turn is-hemi ${className ?? ""}`);
  const badge = element("div", "turn-badge");
  badge.append($("hemi-face").content.cloneNode(true));
  const who = element("div", "turn-who");
  who.append(element("span", "", name));
  const card = element("div", "card");
  turn.append(badge, who, card);
  into.append(turn);
  return card;
}

function hemiTurn(className) {
  const wasPinned = pinned;
  buildHome ??= shown ?? startConversation(new Date());
  const card = hemiCard(listFor(buildHome), className, "Hemi");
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
    const line = element("p", "turn-text");
    line.append(element("b", "busy-word"), ` ${doing}`);
    working.append(line);
  }
  drawBusy();
}

// Puts typed words on screen as lines. A new conversation, unless one is open to add to.
function addTyped(text, conversation) {
  const lines = readLines(text);
  if (!lines.length) return null;
  const into = conversation ?? startConversation(new Date());
  const at = new Date().toISOString();
  for (const line of lines) addLine(into, { ...line, at });
  changed(into);
  stream.scrollTop = stream.scrollHeight;
  pinned = true;
  return into;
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
  for (const old of (buildHome ? listFor(buildHome) : home).querySelectorAll(".app-frame")) {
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
  if (send.disabled) return;
  const how = sending();
  if (how === "build") return agreeBuild.showModal();
  if (how === "note") {
    addTyped(ask.value, shown);
  } else {
    sayInRoom(room, { from: "you", text: ask.value.trim() });
    sayInRoom(room, { from: "hemi", text: NOT_CONNECTED });
    stream.classList.add("has-turns");
    stream.scrollTop = stream.scrollHeight;
    drawComposer();
  }
  ask.value = "";
  fitAsk();
});

agreeBuild.addEventListener("close", () => {
  if (agreeBuild.returnValue !== "yes") return;
  agreeBuild.returnValue = "";
  const text = ask.value;
  // Shown first, so that Hemi's replies land underneath it.
  live = null;
  buildHome = addTyped(text, null);
  ask.value = "";
  fitAsk();
  hemi.build(text).catch(() => {
    ask.value = text;
    fitAsk();
    tell("Hemi could not start on that. Is it still open, and is another build running?");
  });
});

$("clear").addEventListener("click", () => {
  chatOpen = false;
  showRoom(chat);
  tell("");
  tuck();
});

function newConversation() {
  // What Hemi hears next goes into this new conversation's successor, not the one before.
  live = null;
  startConversation(new Date());
  tuck();
  ask.focus();
}
$("new").addEventListener("click", newConversation);
$("plus").addEventListener("click", newConversation);

// The menus under the typing box: the project, the model with its effort, and how freely
// Hemi may act. They are a layout for now: nothing is connected, and each menu says so.
const choices = readChoices(localStorage);
const closers = [];
function closeMenus() {
  for (const close of closers) close();
}
function makeMenu(button, panel, draw) {
  button.setAttribute("aria-haspopup", "true");
  button.setAttribute("aria-expanded", "false");
  closers.push(() => {
    panel.hidden = true;
    button.setAttribute("aria-expanded", "false");
  });
  button.addEventListener("click", () => {
    const opening = panel.hidden;
    closeMenus();
    if (!opening) return;
    draw();
    panel.hidden = false;
    button.setAttribute("aria-expanded", "true");
    panel.querySelector("input, button")?.focus();
  });
}
document.addEventListener("click", (event) => {
  // A menu redraws itself when something in it is picked, so ask where the click went, not
  // where the pressed button is now.
  if (!event.composedPath().includes($("dock-row"))) closeMenus();
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") closeMenus();
});
const TICK = "M5 12.5l4.5 4.5L19 7.5";
function menuItem(name, about, chosen, act) {
  const button = element("button", "menu-item");
  button.type = "button";
  const words = element("span", "menu-words");
  words.append(element("b", "", name));
  if (about) words.append(element("small", "", about));
  button.append(words);
  if (chosen) {
    button.append(icon(TICK));
    button.setAttribute("aria-current", "true");
  }
  button.addEventListener("click", act);
  return button;
}
function choose(what, id, redraw) {
  choices[what] = id;
  saveChoices(localStorage, choices);
  drawChoices();
  redraw();
}
function drawChoices() {
  $("model-name").textContent = nameOfChoice(MODELS, choices.model);
  $("effort-name").textContent = nameOfChoice(EFFORTS, choices.effort);
  $("mode-name").textContent = nameOfChoice(MODES, choices.mode);
  // Hand off opens the AI chosen here.
  const partner = PARTNERS.find((one) => one.id === choices.partner);
  $("partner-name").textContent = partner.name;
  $("hand-open").href = partner.href;
  $("hand-open").textContent = `Copy and open ${partner.name}`;
}
function drawPartnerMenu() {
  $("partner-menu").replaceChildren(
    element("p", "menu-title", "Hemi works with"),
    ...PARTNERS.map((one) => menuItem(one.name, one.about, one.id === choices.partner, () => choose("partner", one.id, drawPartnerMenu))),
    element("p", "menu-note", PARTNER_NOTE),
  );
}

let effortOpen = false;
function drawModelMenu() {
  const panel = $("model-menu");
  const effort = element("button", "menu-item menu-more");
  effort.type = "button";
  effort.setAttribute("aria-expanded", String(effortOpen));
  effort.append(element("b", "", "Effort"), element("small", "", nameOfChoice(EFFORTS, choices.effort)), icon(effortOpen ? "M7 14l5-5 5 5" : "M7 10l5 5 5-5"));
  effort.addEventListener("click", () => {
    effortOpen = !effortOpen;
    drawModelMenu();
  });
  const levels = element("div", "menu-levels");
  levels.hidden = !effortOpen;
  levels.append(element("p", "menu-note", EFFORT_NOTE), ...EFFORTS.map((level) => {
    const item = menuItem(level.name, "", level.id === choices.effort, () => choose("effort", level.id, drawModelMenu));
    if (level.tag) item.querySelector(".menu-words").append(element("small", "tag", level.tag));
    return item;
  }));
  panel.replaceChildren(
    element("p", "menu-note", NOT_CONNECTED_YET),
    ...MODELS.map((model) => menuItem(model.name, model.about, model.id === choices.model, () => choose("model", model.id, drawModelMenu))),
    element("hr"), effort, levels,
  );
}
function drawModeMenu() {
  $("mode-menu").replaceChildren(
    element("p", "menu-title", "How Hemi acts"),
    ...MODES.map((mode) => menuItem(mode.name, mode.about, mode.id === choices.mode, () => choose("mode", mode.id, drawModeMenu))),
    element("p", "menu-note", `${MODE_NOTE} ${NOT_CONNECTED_YET}`),
  );
}

// Projects: a search box, the pinned ones, the rest, and a way to start one. The projects
// are examples until building is connected, and the menu says so on each.
let projectSearch = "";
function drawProjectMenu() {
  const panel = $("project-menu");
  const search = element("input", "field search");
  search.type = "search";
  search.placeholder = "Search sessions";
  search.setAttribute("aria-label", "Search sessions");
  search.value = projectSearch;
  const rows = element("div", "menu-rows");
  const fill = () => {
    const wanted = projectSearch.trim().toLowerCase();
    const found = projects.filter((project) => project.title.toLowerCase().includes(wanted));
    // Real sessions come first; the made-up ones follow, each marked as an example.
    const real = [...library.conversations]
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
      .filter((conversation) => conversation.title.toLowerCase().includes(wanted))
      .map((conversation) => {
        const open = element("button", "menu-item");
        open.type = "button";
        open.append(icon("M4 10.5v3M8 7.5v9M12 4v16M16 8v8M20 10.5v3"), element("b", "", conversation.title));
        if (conversation === shown) open.setAttribute("aria-current", "true");
        open.addEventListener("click", () => {
          closeMenus();
          show(conversation);
        });
        return open;
      });
    const row = (project) => {
      const line = element("div", "menu-line");
      const open = element("button", "menu-item");
      open.type = "button";
      const sign = icon(KINDS[project.kind].icon);
      sign.style.color = tintOf(project.title);
      open.append(sign, element("b", "", project.title), element("small", "tag", "Example"));
      if (project === room) open.setAttribute("aria-current", "true");
      open.addEventListener("click", () => {
        closeMenus();
        showRoom(project);
      });
      const pinned = choices.pinned.includes(project.title);
      const pin = element("button", "icon-button mini");
      pin.type = "button";
      pin.setAttribute("aria-label", pinned ? `Unpin ${project.title}` : `Pin ${project.title}`);
      pin.setAttribute("aria-pressed", String(pinned));
      pin.title = pinned ? "Unpin" : "Pin";
      pin.append(icon("M9 4h6l-1 6 3 3H7l3-3zM12 13v7"));
      pin.addEventListener("click", () => {
        choices.pinned = pinned ? choices.pinned.filter((title) => title !== project.title) : [...choices.pinned, project.title];
        saveChoices(localStorage, choices);
        fill();
      });
      line.append(open, pin);
      return line;
    };
    const pinned = found.filter((project) => choices.pinned.includes(project.title));
    const rest = found.filter((project) => !choices.pinned.includes(project.title));
    rows.replaceChildren(...real);
    if (real.length && found.length) rows.append(element("hr"));
    if (pinned.length) rows.append(element("p", "menu-title", "Pinned"), ...pinned.map(row));
    if (pinned.length && rest.length) rows.append(element("hr"));
    rows.append(...rest.map(row));
    if (!found.length && !real.length) rows.append(element("p", "menu-note", "No session has that name."));
  };
  search.addEventListener("input", () => {
    projectSearch = search.value;
    fill();
  });
  fill();
  const fresh = element("button", "menu-item");
  fresh.type = "button";
  fresh.append(icon("M12 5v14M5 12h14"), element("b", "", "New session"));
  fresh.addEventListener("click", () => {
    closeMenus();
    showRoom(chat);
    tell("A session starts when Hemi listens. Press the microphone, and Hemi says out loud that it has started.", true);
  });
  panel.replaceChildren(search, rows, element("hr"), fresh);
}
makeMenu($("project-button"), $("project-menu"), drawProjectMenu);
makeMenu($("model-button"), $("model-menu"), drawModelMenu);
makeMenu($("partner-button"), $("partner-menu"), drawPartnerMenu);
makeMenu($("mode-button"), $("mode-menu"), drawModeMenu);
drawChoices();

// The opening screen is one circle with three round buttons in it. Listen and Conversation
// sit where the face's eyes are, as on the accessory, and Chat sits under them.
$("listen-big").addEventListener("click", () => mic.click());
// Conversation needs Hemi's server, which the program on a computer and the iPhone app do not
// have. Hans asked for no message box, so there the line under the face says so for a moment. With a conversation on screen that line is
// hidden, and the typing box's own hint says it instead.
let soonTimer;
function notConnected() {
  const line = $("welcome").querySelector("h1");
  line.textContent = "Conversation is coming soon.";
  ask.placeholder = "Conversation is coming soon.";
  clearTimeout(soonTimer);
  soonTimer = setTimeout(() => {
    line.textContent = READY;
    drawComposer();
  }, 2400);
}
$("talk-big").addEventListener("click", beginTalk);
$("talk").addEventListener("click", beginTalk);

// Chat turns the circle into the typing box, and putting the empty box away turns it back.
// Both carry the same view-transition name, so the browser draws one shape changing into
// the other. Without that feature, or with reduced motion, the change is immediate.
function openChat(open) {
  if (chatOpen === open) return;
  morph(() => {
    chatOpen = open;
    drawComposer();
    if (open) ask.focus();
  });
}
$("chat-big").addEventListener("click", () => openChat(true));
function putAway() {
  if (app.classList.contains("is-fresh") && !ask.value) openChat(false);
}
ask.addEventListener("keydown", (event) => {
  if (event.key === "Escape") putAway();
});
// A press on the empty space around the box does the same, for phones.
$("top").addEventListener("pointerdown", (event) => {
  if (!event.target.closest(".dock")) putAway();
});

// The voices Hemi knows, online only. Everything behind this entry is in voices.js, which is
// loaded when it is first pressed.
const voices = $("voices");
voices.hidden = !(online && !window.hemiDemo) && !window.hemiDemo?.voices;
async function openVoices(speaker) {
  tuck();
  try {
    const open = window.hemiDemo?.voices ?? (await import("./voices.js")).open;
    await open(speaker);
  } catch (error) {
    console.error(error);
    tell("Hemi could not open Voices. Reload the page and try again.");
  }
}
voices.addEventListener("click", () => openVoices());

// The face in the top bar opens and closes the sidebar. On a wide screen the sidebar starts
// open beside the chat. On a phone it starts closed and slides over the chat.
function setSide(open) {
  app.dataset.side = open ? "open" : "closed";
  $("open-side").setAttribute("aria-expanded", String(open));
}
setSide(!narrow.matches);
narrow.addEventListener("change", () => setSide(!narrow.matches));
$("open-side").addEventListener("click", () => setSide(app.dataset.side !== "open"));
$("scrim").addEventListener("click", () => setSide(false));

drawKeeping();
show(null);

// A link that ends in ?listen opens ready to listen, so a shortcut can lead straight here,
// such as one on an iPhone's Action button. It asks for one press first, which is also what
// lets the browser open the microphone and speak.
// The front page can also link straight to the voices Hemi knows, with app#voices.
if (location.hash === "#voices" && !voices.hidden) {
  history.replaceState(null, "", location.pathname);
  voices.click();
}
if (new URLSearchParams(location.search).has("listen")) {
  history.replaceState(null, "", location.pathname);
  begin(false);
}

hemi.connect(receive, () => {
  setState("idle");
  tell("This page lost touch with Hemi. Open Hemi again, then reload this page.");
});
