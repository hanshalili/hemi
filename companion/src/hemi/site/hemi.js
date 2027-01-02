// The page for Hemi's site. Its main path is one flow: press the microphone, talk, press Stop,
// and Hemi finishes the transcript, sums it up, writes a prompt and, when the talk was about
// something to make, builds a first version. What it shows lives in this tab only, unless the
// visitor saves a session in this browser (see library.js). While sound goes to the cloud, a line
// under the microphone says where the words go; otherwise they are sent only on a press.
//
// The same page works two ways. Opened from the Hemi program on a computer, it talks to that
// program. Opened from the web, there is no program, so the browser itself does the listening.

import { actionLink, isIPhone, isOwnLink } from "./action.js";
import { drawCard, drawSearch, noneLeft } from "./cards.js";
import { LONGEST_MESSAGE, PARTS, agreedSearch, applyChange, askHemi, forget, lastChange, messagesOf, partsOf, searchWeb, stillFits, undo } from "./chat.js";
import { chime, unlockChimes } from "./chime.js";
import {
  EFFORTS,
  EFFORT_NOTE,
  MODELS,
  MODELS_CONNECTED,
  MODES,
  MODE_NOTE,
  NOT_CONNECTED_YET,
  linkWith,
  openedWith,
  PARTNERS,
  partnersFor,
  nameOfChoice,
  readChoices,
  saveChoices,
} from "./choices.js";
import { BIN, TICK, element, icon, press, tool } from "./draw.js";
import { exampleTalk } from "./example.js";
import { drawer, growFrom, openFrom, worked } from "./feel.js";
import { notesAsText, workOut } from "./notes.js";
import { backgroundFor, forgetFact, forgetProject, projectsIn, toCompare } from "./projects.js";
import { Library, SAVED, alone, asText, fileName, handOff, inPieces, isConversation, matches, mayForget, nameOf, nobodyElse, readLines, titleFrom } from "./library.js";
import { forgetCode, useCode, usesClaude } from "./claude.js";
import { boxed, firstVersion } from "./first-version.js";
import { canLookIn } from "./look-back.js";
import { MEMORY, Memory, forQuestion, learn, toldIn } from "./memory.js";
import { memoryRows, memoryWindow } from "./memory-page.js";
import { notesText, projectPrompt, stepPrompt, sumUp } from "./sum.js";
import { tidied, tidy } from "./tidy.js";
import { authorize, readSearch, toolFor } from "./tools.js";

const $ = (id) => document.getElementById(id);
const app = $("app");
const stream = $("stream");
const home = $("turns-home");
const preview = $("preview");
const alertBox = $("alert");
const mic = $("mic");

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
// After a pick in the sidebar on a phone or an upright tablet, the sidebar slides away again.
const narrow = window.matchMedia("(max-width: 900px)");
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
const memory = new Memory(canKeep ? ownStorage() : null);
const canBuild = hemi.canBuild !== false;
const canCloud = hemi.canCloud === true;

const title = $("title");
const titleEdit = $("title-edit");
let shown = null; // the conversation on screen, or null while a room is
let room = null; // Hemi's own chat, while it is on screen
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

// One shape changing into another: the circle and the typing box share a view-transition name,
// so the browser draws the change. The circle turning into the record button is plain CSS. Without that feature, with
// reduced motion, or when nothing changes shape, the change is immediate.
const still = matchMedia("(prefers-reduced-motion: reduce)");
// Hemi's face moves from the middle of the opening screen to its own window, and back.
function glide(face, from) {
  const to = face.getBoundingClientRect();
  if (still.matches || !from?.width || !to.width) return;
  const across = from.left + from.width / 2 - to.left - to.width / 2;
  const down = from.top + from.height / 2 - to.top - to.height / 2;
  face.animate(
    [{ transform: `translate(${across}px, ${down}px) scale(${from.width / to.width})` }, { transform: "none" }],
    { duration: 560, easing: "cubic-bezier(0.3, 0, 0.1, 1)" },
  );
}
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
  if (state === "listening" && was !== "listening") chime("listen");
  if (state !== "listening" && was === "listening") chime("off");
  const listening = state === "listening";
  app.dataset.state = state;
  stayAwake();
  if (state === "listening") recorded = 0;
  if (state === "starting") {
    heardVoices = [];
    tell("");
  }
  // Before anything is drawn, so that Hemi goes from finishing the transcript to reading it
  // without a gap.
  if (state === "idle") {
    lastHeard = live ?? lastHeard;
    const finished = live;
    live = null;
    if (finished) keepFinished(finished);
    if (shown) drawSave();
    readIfTold();
  }
  // The circle grows into the record button as soon as Hemi starts getting ready, and turns
  // back at Stop. Only when the typing box is open does one shape have to become another. The
  // drawing reads the state as it is by then, so two quick changes cannot land out of order.
  morph(drawComposer, hearingWanted(state) && !app.classList.contains("is-orb"));
  $("status-text").textContent =
    { idle: "Not listening", starting: "Waking up", listening: "Listening", writing: "Writing it down" }[state];
  const does = listening ? "Stop listening" : state === "starting" ? "Hemi is getting ready" : state === "writing" ? "Hemi is writing it down" : "Start listening";
  mic.setAttribute("aria-label", does);
  mic.title = does;
  mic.setAttribute("aria-pressed", String(listening));
  $("listen-big").setAttribute("aria-pressed", String(listening));
  const busy = state === "starting" || state === "writing";
  $("listen-big").disabled = busy;
  $("listen-big").setAttribute("aria-label", listening ? "Stop recording" : "Record");
  $("listen-big").title = listening ? "Stop recording" : "Record";
  drawBusy();
  mic.disabled = busy;
  drawLeft();
  if (state !== "listening") {
    showPreview("");
    $("speech").hidden = true;
  }
  if (state === "idle") {
    drawSide();
    if (shown) drawWork();
  }
}

// A phone that dims and locks its screen closes the microphone, which would cut a long
// recording short. While Hemi listens the screen is asked to stay on; where the device does
// not allow that, listening works as before.
let awake = null;
async function stayAwake() {
  const wanted = ["listening", "writing"].includes(app.dataset.state) && document.visibilityState === "visible";
  if (!wanted) {
    awake?.release().catch(() => {});
    awake = null;
    return;
  }
  if (awake && !awake.released) return;
  try {
    const lock = await navigator.wakeLock?.request("screen");
    if (["listening", "writing"].includes(app.dataset.state)) awake = lock ?? null;
    else lock?.release().catch(() => {});
  } catch {
    // Low battery mode, or a browser without it.
  }
}
document.addEventListener("visibilitychange", stayAwake);

let fading = 0;
// `brief` is for what goes away by itself: true, or after how many milliseconds.
function tell(text, notice = false, brief = false) {
  clearTimeout(fading);
  alertBox.textContent = text;
  alertBox.hidden = !text;
  alertBox.classList.toggle("is-notice", notice);
  if (text && brief) fading = setTimeout(() => tell(""), brief === true ? 2500 : brief);
}

// What Hemi is doing, under the record button and in its own window beside the transcript.
const HEARING = { starting: "Getting ready", listening: "Listening" };
const HEARING_HINT = {
  starting: "Hemi is getting ready. The first time, it downloads its speech model, which can take a minute.",
  listening: "Start talking and the words appear here.",
  writing: "",
};
// The day's share of live words is used up. The recording does not depend on them.
let liveOver = false;
const NO_LIVE_WORDS = "Live words are used up for today. Keep talking: everything is written down after you press Stop.";
let recorded = 0; // seconds recorded so far in this session
const length = (seconds) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
const hearingWanted = (state) => state === "starting" || state === "listening";
function drawHearing() {
  const state = app.dataset.state;
  const on = hearingWanted(state);
  app.classList.toggle("is-hearing", on);
  $("hearing-state").hidden = !on;
  $("hearing-state").textContent = !on ? "" : state === "listening" && recorded ? `${HEARING.listening} · ${length(recorded)}` : HEARING[state];
  // Until the first line is finished, the transcript window says what is going on.
  const empty = state !== "idle" && !stream.classList.contains("has-turns");
  $("words-hint").hidden = !empty;
  $("words-hint").textContent = !empty ? "" : state === "listening" && liveOver ? NO_LIVE_WORDS
    : state === "starting" && hemi.records ? "Hemi is opening the microphone. Start talking after the sound." : HEARING_HINT[state];
  drawNow();
}

// Hemi's own window: its face, listening while people talk and thinking after Stop, until there
// is a summary to show in its place.
function drawNow() {
  const state = app.dataset.state;
  const here = !shown || shown === live;
  // Someone who goes to the chat meanwhile sees the chat.
  const reading = shown?.doing === "sum" && !shown.notes && !chatting(shown);
  const phase = here && hearingWanted(state) ? "listening" : (here && state === "writing") || reading ? "thinking" : "";
  const now = $("now");
  const was = now.dataset.phase ?? "";
  now.hidden = !phase;
  now.dataset.phase = phase;
  drawView();
  if (!phase) return;
  const title = $("now-title");
  title.classList.toggle("busy-word", phase === "thinking");
  if (phase === "listening") title.textContent = state === "starting" ? "Waking up" : "I'm listening";
  else if (was !== phase) title.textContent = busyWord();
  if (was !== phase) drawBusy();
}

// Which sessions Hemi can chat about: any finished one, where there is a server to ask. The example
// is not the person's.
const canChat = (conversation) => canTidy && Boolean(conversation) && !conversation.example && conversation !== live;
// A chat of its own that has not been turned into results yet fills the page like any chat does.
const onlyChat = (conversation) => Boolean(conversation?.talk) && !conversation.notes && !conversation.doing;
const viewOf = (conversation) => {
  const view = conversation?.view ?? (conversation?.notes ? "work" : "words");
  return view === "chat" && (conversation.talk || !canChat(conversation)) ? "words" : view;
};
const chatting = (conversation) => viewOf(conversation) === (conversation.talk ? "words" : "chat");
// Whether the chat is what the person is looking at, so that the typing box belongs under it. On a
// computer a chat of its own stands at the left, beside its results.
const phone = matchMedia("(max-width: 760px)");
const inChat = (conversation) => canChat(conversation) && (chatting(conversation) || (conversation.talk && !phone.matches));
// A phone that is turned on its side can have the width of a computer. Turning it chooses no window:
// one that opens by itself later, such as the summary, still does.
phone.addEventListener("change", () => {
  if (!canChat(shown)) return;
  const { view } = shown;
  look(viewOf(shown));
  shown.view = view;
});

// A phone shows one window at a time: the transcript while people talk, then Hemi thinking, then
// what it made. After that a switch at the top goes between them and the chat. A computer shows
// the transcript beside the other two, with the switch above those.
function drawView() {
  const phase = $("now").hidden ? "" : $("now").dataset.phase;
  const view = phase === "listening" ? "words" : phase === "thinking" ? "work" : viewOf(shown);
  app.dataset.view = view;
  const chatting = view === "chat";
  for (const place of PLACES) $(place).hidden = Boolean(phase) || chatting;
  $("chat-pane").hidden = Boolean(phase) || !chatting;
  $("views").hidden = !shown || Boolean(phase) || onlyChat(shown);
  $("pane-views").hidden = !canChat(shown) || Boolean(phase) || Boolean(shown.talk);
  for (const one of document.querySelectorAll("[data-view]:is(button)")) {
    if (one.dataset.view === "words") one.textContent = shown?.talk ? "Chat" : "Transcript";
    if (one.dataset.view === "chat") one.hidden = !canChat(shown) || Boolean(shown.talk);
    // The computer's switch has no transcript in it: that is always there.
    const on = one.dataset.view === view || (one.dataset.view === "work" && view === "words" && one.closest("#pane-views"));
    one.setAttribute("aria-pressed", String(Boolean(on)));
  }
}
// Goes to one of the windows. The typing box comes with the chat, and the circle with the others.
// `then` runs once the new view is drawn, which can be a moment later.
function look(view, typing = false, then = () => {}) {
  shown.view = view;
  morph(() => {
    chatOpen = inChat(shown) || (chatOpen && !canChat(shown));
    drawWork();
    drawComposer();
    drawView();
    if (view === "chat" || (shown.talk && view === "words")) toEnd();
    if (typing && chatOpen) ask.focus();
    then();
  }, chatOpen !== inChat(shown));
}
for (const one of document.querySelectorAll("[data-view]:is(button)")) one.addEventListener("click", () => look(one.dataset.view));

function showPreview(text) {
  // Words Hemi is in the middle of hearing show in the transcript window, also before the
  // first finished line has opened a conversation.
  const here = text && (shown ? shown === live : !stream.classList.contains("has-turns") && app.dataset.state !== "idle");
  preview.textContent = here ? `${text} …` : "";
  preview.hidden = !here;
  if (here) stayAtBottom(true);
}

// Someone is talking and the words are on their way.
function showSpeech(on) {
  const here = on && app.dataset.state === "listening" && (!shown || shown === live);
  const wasPinned = pinned;
  $("speech").hidden = !here;
  if (here) stayAtBottom(wasPinned);
}

let pinned = true;
stream.addEventListener("scroll", () => {
  pinned = stream.scrollHeight - stream.scrollTop - stream.clientHeight < 80;
});
function stayAtBottom(wasPinned) {
  if (wasPinned) stream.scrollTop = stream.scrollHeight;
}

// Asks a yes or no question in the page's own dialog.
function confirm(title, text, yes) {
  const dialog = $("confirm");
  $("confirm-title").textContent = title;
  $("confirm-text").textContent = text;
  $("confirm-yes").textContent = yes;
  dialog.returnValue = "";
  openFrom(dialog);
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

// The start screen.
const chat = { title: "Hemi", tag: "", list: element("ol", "turns") };
function showRoom(to) {
  leave();
  shown = null;
  room = to;
  home.replaceChildren(to.list);
  $("cleaned").hidden = true;
  drawWork(true);
  stream.classList.toggle("has-turns", to.list.children.length > 0);
  title.textContent = to.title;
  title.disabled = true;
  title.removeAttribute("title");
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

// Beside the transcript is Hemi's window. After Stop it holds what Hemi's AI made of the session.
// Where no AI was asked, because sound stays on the device or someone said stop, it holds what
// plain rules in notes.js worked out here, and a button that asks the AI.
// Shows one line of the transcript. On a computer the chat or summary beside it stays.
function showLine(id) {
  if (phone.matches) look("words");
  pointAt(id);
}
function pointAt(id) {
  const line = app.querySelector(`[data-turn="${id}"]`);
  line?.scrollIntoView({ block: "center", behavior: phone.matches || still.matches ? "auto" : "smooth" });
  line?.classList.add("is-found");
  setTimeout(() => line?.classList.remove("is-found"), 1600);
}
const STANDING = { agreed: "Backed", open: "Not taken up yet", dropped: "Dropped" };
function ideaRow(idea) {
  const row = element("li", `idea is-${idea.standing}`);
  const go = element("button", "idea-text", idea.text);
  go.type = "button";
  go.title = "Show this line in the transcript";
  go.addEventListener("click", () => showLine(idea.turn));
  const who = idea.backedBy ? `Raised by ${idea.by}, backed by ${idea.backedBy}` : `Raised by ${idea.by}`;
  row.append(element("small", "chip", STANDING[idea.standing]), go, element("small", "idea-who", who));
  return row;
}
// Hemi's window has three places: what was said, what was made from it, and the rest. They hold parts,
// and a part stays as it is until something in it changes. So nothing blinks while someone reads it, and
// a first version does not start from the beginning when something else is new.
const PLACES = ["work", "sketch", "rest"];
const drawnFrom = new WeakMap(); // what each part was last drawn from
let drawnFor = ""; // which session the parts are of, and which view of it
function drawFor(what) {
  if (what === drawnFor) return;
  drawnFor = what;
  for (const place of PLACES) $(place).replaceChildren();
}
function part(place, name, from, draw) {
  let box = $(place).querySelector(`:scope > [data-part="${name}"]`);
  if (!box) {
    box = element("div", "part");
    box.dataset.part = name;
    $(place).append(box);
  }
  const now = JSON.stringify(from);
  if (drawnFrom.get(box) === now) return;
  drawnFrom.set(box, now);
  box.replaceChildren(...draw());
}

function drawWork(away = false) {
  drawNow();
  if (away || !shown) return drawFor("");
  drawTalk();
  // Once Hemi's AI has summed the session up, that takes the place of what the rules found.
  if (shown.notes && (canTidy || shown.example)) drawSummary(shown);
  else if (canTidy) drawUnread(shown);
  else drawRules(shown);
  drawBusy();
}

// What plain rules in notes.js found in a session, in words and as a sketch. `blanks` says that no idea
// was heard yet, which only helps someone who is still talking.
function found(conversation, notes, blanks) {
  const words = [element("p", "work-note", "Worked out on this device by simple rules, with no AI model, so it can miss things. The transcript is the record.")];
  const idea = notes.about || blanks;
  if (idea) words.push(element("h2", "", "The idea"), element("p", notes.about ? "work-about" : "work-none", notes.about || "No idea heard yet. Hemi listens for words like “what if” and “we could”."));
  if (notes.ideas.length) {
    const list = element("ul", "ideas");
    list.append(...notes.ideas.map(ideaRow));
    words.push(element("h2", "", "Ideas, and who raised them"), list);
  }
  if (notes.questions.length) {
    const list = element("ul", "ideas");
    list.append(...notes.questions.map((one) => {
      const row = element("li", "idea");
      row.append(element("span", "idea-text", one.text), element("small", "idea-who", `Asked by ${one.by}`));
      return row;
    }));
    words.push(element("h2", "", "No answer yet"), list);
  }
  if (notes.ideas.length) words.push(element("p", "work-state", notes.settled ? "It sounds settled." : conversation === live ? "Still being worked out." : ""));
  if (!idea) return { words, sketch: [] };

  const card = element("div", "sketch-card");
  card.append(element("b", "sketch-title", conversation.title), element("p", "sketch-about", notes.about || "Waiting for the idea."));
  const rows = element("ul", "sketch-rows");
  rows.append(...["agreed", "open"].flatMap((standing) => notes.ideas
    // The idea itself is the card's first line, so it is not repeated as a row.
    .filter((idea) => idea.standing === standing && idea.turn !== notes.aboutTurn)
    .map((idea) => element("li", standing === "open" ? "is-waiting" : "", idea.text))));
  if (rows.children.length) card.append(rows);
  const sketch = [
    element("h2", "", "First version"), card,
    element("p", "work-note", "A sketch from what was said, not a working app. Solid rows are ideas someone backed; dashed rows are still open. Your AI builds the real one."),
  ];
  return { words, sketch };
}
// How the prompt begins that is put together on this device, and the way to all of it.
function ownPromptPart(conversation) {
  const go = element("button", "button", "Get prompt");
  go.type = "button";
  go.addEventListener("click", () => openPrompt(conversation));
  return [
    element("h2", "", "Your prompt"),
    element("pre", "prompt-peek", conversation.turns.length ? ownPrompt(conversation).slice(0, 420) : "The prompt is written from the transcript once there are words."),
    element("p", "work-note", "For the AI you use. Nothing is sent until you take it there yourself."),
    go,
  ];
}

// On a computer that runs Hemi there is no AI to ask, so the rules are all there is, also while
// people talk.
function drawRules(conversation) {
  drawFor(`${conversation.id} rules`);
  const { words, sketch } = found(conversation, workOut(conversation.turns), true);
  const prompt = ownPromptPart(conversation);
  prompt.at(-1).classList.add("button-main");
  $("work").replaceChildren(...peopleToRemember(), ...words);
  $("sketch").replaceChildren(...sketch, ...prompt);
}

// A session Hemi's AI has not read: nobody was told that it would, someone said stop, or it could not.
// The way to a summary comes first, then the prompt, which needs no AI.
function drawUnread(conversation) {
  const { unread, doing, turns } = conversation;
  const over = conversation !== live && turns.length > 0;
  const notes = workOut(turns);
  const own = over ? ownPrompt(conversation) : "";
  drawFor(`${conversation.id} unread`);
  part("work", "offer", [over, unread, Boolean(doing), usesClaude()], () => (!over ? [] : unread ? unreadPart(conversation) : sumOffer(conversation)));
  // After a try that failed it can go straight to an AI: the people in it knew that one would read it.
  part("sketch", "prompt", [own, unread, choices.partner], () => (!over ? [] : unread ? promptPart(conversation, () => own) : ownPromptPart(conversation)));
  part("rest", "found", [over, notes, conversation.title], () => {
    if (!over || !(notes.about || notes.ideas.length || notes.questions.length)) return [];
    const { words, sketch } = found(conversation, notes, false);
    return [...words, ...sketch];
  });
  part("rest", "people", whoToRemember(), peopleToRemember);
}
// Why there is no summary, where it would be. The bright button is the prompt's, which works now.
function unreadPart(conversation) {
  const again = sumButton(conversation, "Sum up");
  again.classList.remove("button-main");
  return [element("h2", "", "Summary"), element("p", "work-about", conversation.unread), again];
}

// People Hemi told apart in the session that just ended and has no name for. Remembering one
// is that person's choice, asked in the Voices dialog; nothing is kept from here.
const whoToRemember = () => (shown === lastHeard && shown !== live ? heardVoices : []);
function peopleToRemember() {
  const voices = whoToRemember();
  if (!voices.length) return [];
  const list = element("ul", "ideas");
  list.append(...voices.map((voice) => {
    const row = element("li", "idea");
    const go = element("button", "button button-small", `Remember ${voice.speaker}`);
    go.type = "button";
    go.addEventListener("click", () => openVoices(voice.speaker));
    row.append(element("span", "idea-text", voice.speaker), element("small", "idea-who", `Spoke for about ${Math.round(voice.seconds)} seconds`), go);
    return row;
  }));
  return [
    element("h2", "", "People Hemi can remember"),
    element("p", "work-note", "Only with that person's yes. Hemi then knows their voice in later sessions, on this device."),
    list,
  ];
}

// What happens after Stop, without another press: Hemi's AI reads the session, writes a summary
// with next steps, then a prompt, and then a first version if people talked about making
// something. The words go out by themselves only when a line on the screen said so during the
// whole recording (`told`), and never after someone said stop. Otherwise a button asks.
const FEW_WORDS = 5;
let told = null; // what the screen said when this recording began: { claude }, or null
let due = null; // the session to read as soon as the transcript is finished
const willRead = () => canTidy && usesCloud();
function readIfTold() {
  const conversation = due;
  const promise = told;
  due = null;
  told = null;
  if (!conversation || !promise || !library.conversations.includes(conversation)) return;
  // Claude was turned on during the recording: nobody was told that Anthropic would keep it.
  if (usesClaude() && !promise.claude) return;
  const words = conversation.turns.reduce((sum, turn) => sum + wordsOf(turn.text).length, 0);
  if (words < FEW_WORDS) return tell("That was only a few words, so Hemi stopped at the transcript. Record again and say a little more.", true);
  readSession(conversation);
}

const AI = () => (usesClaude() ? "Claude" : "Hemi's AI");
const sumNote = () => `Summary, next steps, a prompt, and a first version if you talked about making something. ${usesClaude()
  ? "Sends these words through Cloudflare to Anthropic, where Claude reads them. Anthropic keeps them for 30 days. If Claude cannot answer, Gemma on Cloudflare does, and keeps nothing."
  : "Sends these words to Cloudflare, where Gemma, an open AI model from Google, reads them. Nothing is kept there."} Press it only if the people who spoke are fine with that.`;
const NOT_CLAUDE = "Claude could not write this one, so Gemma did. The daily limit may be reached or the credit used up.";
function sumButton(conversation, label) {
  const go = element("button", "button button-main", label);
  go.type = "button";
  go.id = "sum-up";
  go.disabled = Boolean(conversation.doing);
  go.addEventListener("click", () => readSession(conversation));
  return go;
}
function sumOffer(conversation) {
  return [sumButton(conversation, "Sum up"), element("p", "work-note", sumNote())];
}

// What Hemi is doing with a session: "sum", "prompt", "build" or nothing. Answers false when the
// session was deleted meanwhile: then nothing of it is sent any more.
function nowDoing(conversation, step) {
  conversation.doing = step;
  if (!isWriting(conversation)) for (const go of conversation.waiting?.splice(0) ?? []) go();
  if (!library.conversations.includes(conversation)) return false;
  changed(conversation);
  drawBusy();
  return true;
}
// A question may be about the summary or the prompt, so it waits while those are being written. It
// does not wait for the first version, which takes longest and which no answer needs.
const isWriting = ({ doing }) => doing === "sum" || doing === "prompt";
const whenWritten = (conversation) => isWriting(conversation) && new Promise((go) => { (conversation.waiting ??= []).push(go); });

async function readSession(conversation) {
  if (conversation.doing) return;
  const next = (step) => nowDoing(conversation, step);
  tell("");
  next("sum");
  // Projects are read from saved sessions only, so one that is not saved neither uses nor adds any.
  const before = conversation.kept ? otherProjects(conversation) : [];
  const summed = await sumUp(conversation, fetch, toCompare(before));
  if (!summed.notes) {
    // Without an older summary to keep, Hemi's window says what happened. A chat stays a chat.
    const calmly = !conversation.talk && !conversation.notes;
    conversation.unread = calmly ? summed.problem : "";
    next("");
    if (conversation.talk) conversation.view = "words";
    if (conversation === shown) {
      if (conversation.talk) look("words");
      if (calmly) look("work");
      else tell(summed.problem);
    }
    return;
  }
  const { notes } = summed;
  Object.assign(conversation, { notes, made: { prompt: "", page: "" }, unread: "", trouble: "", toBuild: Boolean(notes.project), gemma: usesClaude() && summed.by === "gemma" });
  forget(conversation);
  redrawChanges(conversation);
  drawCleaned(conversation, summed.clean());
  // The first words make a poor title. A name the person gave stays.
  if (!conversation.named && notes.title) {
    conversation.title = notes.title;
    if (conversation === shown) title.textContent = conversation.title;
  }
  conversation.maybe = null;
  if (conversation.kept && !conversation.belongs) {
    const found = summed.continues && before[summed.continues.at];
    if (found && summed.continues.sure) conversation.belongs = { id: found.id, name: found.name };
    else if (found) conversation.maybe = { id: found.id, name: found.name };
    else if (notes.project) conversation.belongs = { id: crypto.randomUUID(), name: notes.project.name };
  }
  learnFrom(conversation);
  await writePrompt(conversation, next);
  if (notes.project) await build(conversation);
  next("");
  sayWhereItIs(conversation);
}

// Once, when the first results are complete: where the list is not in sight, a session looks lost.
function sayWhereItIs(conversation) {
  if (choices.hinted || !conversation.kept || conversation !== shown || app.dataset.side === "open") return;
  choices.hinted = true;
  saveChoices(ownStorage(), choices);
  tell("Saved in this browser. Find it again in the menu at the top left.", true, 8000);
}

async function build(conversation) {
  conversation.toBuild = false;
  if (!nowDoing(conversation, "build")) return;
  const built = await firstVersion(conversation, conversation.notes.project);
  conversation.made.page = built.page ?? "";
  conversation.trouble = built.problem ?? "";
  nowDoing(conversation, "");
}

// Whose words a recording holds, as `authorize` asks. With one voice they are most likely the
// person's own, and Hemi may suggest something from them. With several, nothing comes of them.
const originOf = (conversation) => (alone(conversation) ? "hemi_suggestion" : "overheard");
// What the person told about themselves in a recording that is saved. It is looked for beside the
// prompt, so nobody waits for it. In a typed chat Hemi learns as it goes.
async function learnFrom(conversation) {
  const origin = originOf(conversation);
  conversation.about = null;
  if (!conversation.kept || conversation.talk || !memory.on || !memory.available || authorize("remember", origin) !== "run") return;
  const remember = await toldIn(conversation.turns);
  if (!library.conversations.includes(conversation)) return;
  conversation.about = learn(memory, { remember, forget: [] }, { origin, words: conversation.turns.map(({ text }) => text), from: conversation.id });
  if (conversation === shown) drawWork();
}
const otherProjects = (conversation) => projectsIn(library.kept.filter((other) => other !== conversation));

async function writePrompt(conversation, next) {
  const { notes } = conversation;
  const at = (moment) => clock.format(moment);
  if (!next("prompt")) return;
  // The new summary begins at its top. Someone who reads the chat meanwhile stays where they are.
  if (conversation === shown && viewOf(conversation) !== "chat") $("pane-work").scrollTop = 0;
  const project = conversation.belongs && otherProjects(conversation).find(({ id }) => id === conversation.belongs.id);
  const known = originOf(conversation) === "overheard" ? [] : forQuestion(memory, conversation.turns.map(({ text }) => text).join(" "));
  const wrote = await tidy(conversation, fetch, project ? backgroundFor(project) : null, known.map(({ text }) => text));
  conversation.knew = Boolean(wrote.knew);
  // Without an answer there is still a prompt: the one put together here from the summary.
  conversation.made.prompt = wrote.prompt ? tidied(wrote.prompt, conversation, at)
    : notes.project ? projectPrompt(notes, conversation, at) : ownPrompt(conversation);
  forget(conversation, ["prompt"]);
  redrawChanges(conversation);
}

// The person says which project a session belongs to, and the prompt is written again with what
// is known about that one, or without any.
async function putIn(conversation, project) {
  if (conversation.doing) return;
  conversation.maybe = null;
  conversation.belongs = project && { id: project.id, name: project.name };
  await writePrompt(conversation, (step) => nowDoing(conversation, step));
  nowDoing(conversation, "");
}

// Which project this session goes on with: a question when Hemi is not sure, and otherwise a choice
// the person can change.
function projectPart(conversation) {
  if (!conversation.kept) return [];
  const others = otherProjects(conversation);
  const { belongs, maybe, doing } = conversation;
  const press = (label, act) => {
    const button = element("button", "button button-small", label);
    button.type = "button";
    button.disabled = Boolean(doing);
    button.addEventListener("click", act);
    return button;
  };
  const row = element("div", "project-row");
  row.id = "session-project";
  if (maybe && !belongs) {
    row.append(element("span", "", `Is this about ${maybe.name}?`), press("Yes", () => putIn(conversation, maybe)), press("No", () => {
      conversation.maybe = null;
      if (conversation.notes.project) conversation.belongs = { id: crypto.randomUUID(), name: conversation.notes.project.name };
      changed(conversation);
    }));
    return [row];
  }
  // In the first session with a project there is nothing to choose or to know yet.
  if (!others.length) return [];
  const pick = element("select", "project-pick");
  pick.setAttribute("aria-label", "Project");
  pick.disabled = Boolean(doing);
  const all = belongs && !others.some(({ id }) => id === belongs.id) ? [belongs, ...others] : others;
  pick.append(new Option("No project", ""), ...all.map(({ id, name }) => new Option(name, id)));
  pick.value = belongs?.id ?? "";
  pick.addEventListener("change", () => putIn(conversation, all.find(({ id }) => id === pick.value) ?? null));
  row.append(element("span", "", "Project"), pick);
  if (belongs) row.append(press("What Hemi knows", () => openProject(belongs.id)));
  return [row];
}

function openProject(id) {
  const project = projectsIn(library.kept).find((one) => one.id === id);
  if (!project) return $("known").open && $("known").close();
  const forget = (what) => {
    const row = element("li", "idea known-fact");
    row.append(element("span", "idea-text", what), tool(`Forget: ${what}`, BIN, () => {
      forgetFact(id, what, library.conversations);
      library.save();
      openProject(id);
    }));
    return row;
  };
  $("known-title").textContent = project.name;
  $("known-about").textContent = `From ${project.sessions === 1 ? "1 session" : `${project.sessions} sessions`} in this browser. The newest go along when you talk about it.`;
  $("known-facts").replaceChildren(
    ...(project.goal ? [forget(project.goal)] : []),
    ...project.facts.map(({ text }) => forget(text)),
  );
  $("known-forget").onclick = () => {
    forgetProject(id, library.conversations);
    library.save();
    $("known").close();
    drawWork();
  };
  if (!$("known").open) openFrom($("known"));
}

// Holds the place of something that is being made, in its size, so that nothing below it moves when it
// comes. `playful` is for the one thing Hemi works on right now.
function waitingBox(size, what, playful = true) {
  const box = element("div", `work-wait ${size}`);
  box.append(...(playful ? [element("b", "busy-word", busyWord())] : []), element("span", "", what));
  return box;
}
// A button whose words turn into others for a moment once it has worked.
function copyButton(id) {
  const button = element("button", "button swaps");
  button.type = "button";
  button.id = id;
  button.dataset.done = "Copied";
  button.append(element("span", "", "Copy"));
  return button;
}
// One link for each AI the prompt can go to. The one used last comes first and is the bright one, so
// there is one clear next step. `prompt` gives the words at the moment of the press.
function openLinks(prompt, pressed) {
  return partnersFor(choices.partner, choices.used).map((partner, at) => {
    const open = element("a", `button${at ? "" : " button-main"}`, `Open in ${partner.name}`);
    open.dataset.ai = partner.id;
    open.href = partner.href;
    open.target = "_blank";
    open.rel = "noopener";
    open.addEventListener("click", (event) => {
      const link = linkWith(partner, prompt());
      open.href = link.href;
      pressed(event, openedWith(partner, link.filled));
      if (event.defaultPrevented) return;
      // Remembered now and drawn next time, so no button moves under the finger.
      choices.used = partner.id;
      saveChoices(ownStorage(), choices);
    });
    return open;
  });
}
async function copyPrompt(prompt, done, words, button) {
  try {
    await navigator.clipboard.writeText(prompt());
    if (button) worked(button);
    done.textContent = words;
  } catch {
    done.textContent = "This browser did not let Hemi copy. Select the prompt above and copy it yourself.";
  }
}
// What someone has just waited for is uncovered from the top. Opened again later it is simply there.
const awaited = { prompt: new WeakSet(), page: new WeakSet() };
function unroll(conversation, what, node) {
  if (awaited[what].delete(conversation)) node.classList.add("unrolls");
  return node;
}
// How the prompt begins, and where it can go with one press. All of it is in a window of its own: a box
// that scrolls inside the page would catch the finger that scrolls past it.
function promptPart(conversation, prompt) {
  const coming = conversation.doing === "prompt";
  if (!coming && !prompt()) return [];
  const top = element("div", "part-top");
  const all = element("button", "link", "Show all");
  all.type = "button";
  all.id = "prompt-all";
  all.inert = coming;
  all.addEventListener("click", () => openPrompt(conversation));
  top.append(element("h2", "", "Your prompt"), all);
  if (coming) awaited.prompt.add(conversation);
  const box = coming ? waitingBox("is-prompt", "Writing your prompt") : unroll(conversation, "prompt", element("pre", "prompt-full", prompt()));
  // Words that were just selected are there to be copied, not to open the window.
  if (!coming) box.addEventListener("click", () => String(getSelection()) || openPrompt(conversation));
  const done = element("p", "work-note", "Once you open it in an AI or paste it there, that AI's company receives these words.");
  done.setAttribute("role", "status");
  const copy = copyButton("copy-prompt");
  copy.addEventListener("click", () => copyPrompt(prompt, done, "Copied. Paste it into your AI.", copy));
  const actions = element("div", "work-actions");
  actions.inert = coming;
  actions.append(...openLinks(prompt, (event, words) => copyPrompt(prompt, done, words)), copy);
  const knew = element("p", "work-note");
  knew.append("It also uses something that Hemi remembers about you. ", press("Open Memory", openMemory, "link"));
  return [top, box, actions, ...(conversation.knew && !coming ? [knew] : []), done];
}

// The first version runs in a closed box: it can load, send and open nothing.
function boxFor(page, name) {
  const frame = element("iframe", "made-frame");
  frame.title = name;
  frame.setAttribute("sandbox", "allow-scripts allow-forms allow-modals");
  boxed(page).then((document) => { frame.srcdoc = document; }).catch((error) => console.error(error));
  return frame;
}
$("made").addEventListener("close", () => $("made-page").replaceChildren());
// The small first version itself grows into the big window, and goes back into its place.
let grown = null;
function enlarge(small) {
  grown = small;
  $("made").showModal();
  growFrom($("made"), small);
}
$("made").querySelector("form").addEventListener("submit", async (event) => {
  event.preventDefault();
  await growFrom($("made"), grown, true);
  $("made").close();
});
// Only when they talked about something to make.
function buildPart(conversation) {
  const { notes: { project }, made, trouble, doing, toBuild } = conversation;
  const coming = toBuild || doing === "build";
  if (!project || !(coming || made.page || trouble)) return [];
  let box;
  if (coming) {
    awaited.page.add(conversation);
    box = doing === "build" ? waitingBox("is-page", `Building a first version of ${project.name}. This can take a minute.`)
      : waitingBox("is-page", "Hemi builds it once your prompt is written.", false);
  } else if (made.page) {
    box = unroll(conversation, "page", boxFor(made.page, project.name));
  } else {
    box = waitingBox("is-page", trouble, false);
    const again = element("button", "button button-small", "Try again");
    again.type = "button";
    again.addEventListener("click", () => conversation.doing || build(conversation));
    box.append(again);
  }
  const big = element("button", "button", "Open it big");
  big.type = "button";
  big.addEventListener("click", () => {
    $("made-title").textContent = project.name;
    $("made-page").replaceChildren(boxFor(made.page, project.name));
    enlarge(box);
  });
  const save = element("button", "button", "Save it as a file");
  save.type = "button";
  save.addEventListener("click", async () => {
    const name = project.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "first-version";
    saveFile(new Blob([await boxed(made.page)], { type: "text/html" }), `${name}.html`);
  });
  const actions = element("div", "work-actions");
  actions.inert = coming || !made.page;
  actions.append(big, save);
  return [
    element("h2", "", "First version"), element("p", "sketch-about", project.goal), box, actions,
    element("p", "work-note", "A simple start, to try the idea. It runs closed off and can't send or open anything."),
  ];
}

// The button for a step that is something for the calendar, or something to write to someone. It asks
// for that in the chat, where the event or the message then stands and can still be talked about.
const STEP_TOOLS = { calendar: ["Add to calendar", "Put this in my calendar: "], message: ["Draft message", "Write this message for me: "] };
function stepTool({ text }) {
  const [label, asks] = STEP_TOOLS[toolFor(text)] ?? [];
  if (!label) return [];
  const go = press(label, () => look("chat", false, () => say(`${asks}${text}`)));
  go.setAttribute("aria-label", `${label}: ${text}`);
  return [go];
}
// What to do next, each with a prompt of its own, and with the tool that fits it.
function stepsPart(conversation) {
  const { steps } = conversation.notes;
  if (!steps.length) return [];
  const list = element("ul", "ideas");
  list.append(...steps.map((step) => {
    const row = element("li", "idea step");
    const go = press("Get prompt", () => openHand(stepPrompt(step, conversation.notes, conversation, (moment) => clock.format(moment)), "Your prompt for this step"));
    go.setAttribute("aria-label", `Get a prompt for: ${step.text}`);
    const fits = canChat(conversation) ? stepTool(step) : [];
    const actions = element("div", "card-actions");
    actions.append(...fits, go);
    row.classList.toggle("has-tool", fits.length > 0);
    row.append(element("span", "idea-text", step.text), ...(step.by ? [element("small", "idea-who", step.by)] : []), actions);
    return row;
  }));
  return [element("h2", "", "Next steps"), list];
}
// What the person told about themselves in a recording. Hemi keeps none of it without a yes.
function aboutPart(conversation) {
  const rows = conversation.about ? memoryRows(conversation.about, { memory, from: conversation.id, open: openMemory, save: () => {} }) : [];
  return rows.length ? [element("h2", "", "About you"), ...rows] : [];
}
function listed(name, items) {
  if (!items.length) return [];
  const points = element("ul", "points");
  points.append(...items.map((item) => element("li", "", item)));
  return [element("h2", "", name), points];
}
function againPart(conversation) {
  if (conversation.doing || conversation.example) return [];
  const again = sumButton(conversation, "Do it again");
  again.classList.remove("button-main");
  return [element("p", "work-note", `${conversation.gemma ? "Gemma" : AI()} wrote this and can get things wrong. The transcript is the record. Doing it again sends the words again.`), again];
}

// In the order people need it: what it was about, what to do, the prompt to do it with, what Hemi made,
// and then the details. What is still being made has its place from the start.
function drawSummary(conversation) {
  const { notes, made, doing, example, gemma, belongs, maybe, kept, trouble, toBuild } = conversation;
  drawFor(`${conversation.id} results`);
  part("work", "summary", [notes.summary, gemma], () => [
    ...(example ? [element("p", "work-note", "An invented talk, to show what you get. Nothing was recorded or sent.")] : []),
    element("h2", "", "Summary"), element("p", "work-about", notes.summary),
    ...(gemma ? [element("p", "work-note", NOT_CLAUDE)] : []),
  ]);
  part("work", "project", [belongs, maybe, kept, Boolean(doing), otherProjects(conversation).map(({ id, name }) => [id, name])], () => projectPart(conversation));
  part("work", "steps", [notes.steps, canChat(conversation)], () => stepsPart(conversation));
  part("sketch", "prompt", [made.prompt, doing === "prompt", choices.partner, conversation.knew], () => promptPart(conversation, () => conversation.made.prompt));
  part("sketch", "page", [notes.project, made.page, trouble, toBuild, doing === "build"], () => buildPart(conversation));
  part("rest", "lists", [notes.decided, notes.open, notes.points], () => [...listed("Decided", notes.decided), ...listed("Still open", notes.open), ...listed("Also worth keeping", notes.points)]);
  part("rest", "people", whoToRemember(), peopleToRemember);
  part("rest", "about", [conversation.about], () => aboutPart(conversation));
  part("rest", "again", [doing, gemma, usesClaude()], () => againPart(conversation));
}
// After the summary, the transcript reads without "um" and with clear mishearings put right.
// What was heard is kept, and a link under the transcript shows it.
function drawCleaned(conversation, turns = conversation.turns) {
  for (const turn of turns) {
    const words = lists.get(conversation.id)?.querySelector(`[data-turn="${turn.id}"] .turn-text`);
    if (words) words.textContent = wordsShown(conversation, turn);
  }
  if (conversation !== shown) return;
  const count = conversation.turns.filter((turn) => turn.heard).length;
  $("cleaned").hidden = !count;
  $("cleaned-text").textContent = conversation.asHeard ? "This is what Hemi heard." : `Hemi cleaned up ${count === 1 ? "1 line" : `${count} lines`}.`;
  $("as-heard").textContent = conversation.asHeard ? "Show it cleaned up" : "Show what it heard";
}
const wordsShown = (conversation, turn) => (conversation.asHeard && turn.heard) || turn.text;
$("as-heard").addEventListener("click", () => {
  shown.asHeard = !shown.asHeard;
  drawCleaned(shown);
});

// The chat with Hemi

// One short line under the box. "Privacy" in the sidebar has the rest.
const readsChat = () => {
  const what = shown && !shown.talk ? "this chat and session" : "this chat";
  return usesClaude() ? `Claude reads ${what}. Anthropic keeps it for 30 days.` : `An AI reads ${what}. It can make mistakes.`;
};
// Anything longer than one message, and a conversation that someone pasted, is something to read.
const isMessage = (text) => text.length <= LONGEST_MESSAGE && !isConversation(text);
const talkList = $("talk-list");
const chatList = (conversation) => (conversation.talk ? listFor(conversation) : talkList);

// The newest message is what someone wants to see. The transcript of a recorded session stays where
// it is, because the chat about it stands beside it.
function toEnd() {
  const pane = shown.talk ? stream : chatting(shown) ? $("pane-work") : null;
  if (!pane) return;
  const last = [...chatList(shown).querySelectorAll(".message")].at(-1);
  // An empty chat starts at its first line, and a message that is taller than the window too.
  pane.scrollTop = last ? pane.scrollHeight : 0;
  const hidden = last ? pane.getBoundingClientRect().top + ABOVE - last.getBoundingClientRect().top : 0;
  if (hidden > 0) pane.scrollTop -= hidden;
}
const ABOVE = 16; // pixels of room over it

function drawMessage(conversation, message) {
  const fromHemi = message.by === "hemi";
  const item = element("li", `turn message ${fromHemi ? "is-hemi" : "is-you"}`);
  item.dataset.turn = message.id;
  const words = element("div", "card");
  words.append(element("p", "turn-text", message.text));
  if (fromHemi) {
    const badge = element("div", "turn-badge");
    badge.append($("hemi-face").content.cloneNode(true));
    item.append(badge);
    words.append(...cardsPart(conversation, message), ...linesPart(conversation, message), ...sourcesPart(message), ...pagesPart(message), ...changePart(conversation, message), ...memoryRows(message, {
      memory, from: conversation.id, open: openMemory, save: () => changed(conversation),
    }));
  }
  item.append(words);
  if (!conversation.talk && !fromHemi) {
    // What used to be typed as a note can still join the transcript.
    const add = element("button", "link add-note", "Add to transcript");
    add.type = "button";
    add.addEventListener("click", () => {
      add.remove();
      for (const words of inPieces(message.text)) addLine(conversation, { text: words.trim(), at: new Date().toISOString(), note: true });
      changed(conversation);
      showLine(conversation.turns.at(-1).id);
    });
    item.append(add);
  }
  return item;
}

// The lines an answer rests on, in the words of the transcript. A press shows each in its place.
function linesPart(conversation, { lines = [] }) {
  const found = lines.map((id) => conversation.turns.find((turn) => turn.id === id)).filter(Boolean);
  if (!found.length) return [];
  const all = element("div", "sources");
  all.append(...found.map((turn) => {
    const go = element("button", "source");
    go.type = "button";
    go.title = "Show this line in the transcript";
    go.append(element("small", "", `${nameOf(turn)}, ${clock.format(new Date(turn.at))}`), element("span", "", turn.text));
    go.addEventListener("click", () => showLine(turn.id));
    return go;
  }));
  return [all];
}

// What Hemi prepared for the person's calendar, for them to send, or to search the web for. They typed
// the message that asked for it, so it is their own request.
const cardsPart = (conversation, message) => [
  ...(message.cards ?? []).map((card, at) => drawCard(card, {
    id: `${message.id}-${at}`, origin: "owner_request", used: choices, save: () => changed(conversation),
    use: (what, used) => {
      choices[what] = used;
      saveChoices(localStorage, choices);
    },
  })),
  ...(message.web ? [drawSearch(message.web, {
    origin: "owner_request", busy: conversation.searching === message.id, save: () => changed(conversation), search: () => searchFor(conversation, message),
  })] : []),
];

// The pages that an answer from the web came from, to open in a tab of their own.
function pagesPart({ pages = [], check }) {
  const all = element("div", "sources");
  all.append(...pages.map(({ title, url, site }) => {
    const open = Object.assign(element("a", "source"), { href: url, target: "_blank", rel: "noopener noreferrer", title: "Open this page in a new tab" });
    open.append(element("small", "", site), element("span", "", title));
    return open;
  }));
  return [...(pages.length ? [all] : []), ...(check ? [element("p", "work-note", "One number in this answer is not on the pages that Hemi read. Check it there.")] : [])];
}

// The other sessions an answer came from. A press opens each at the line that says it.
function sourcesPart({ sources = [] }) {
  const found = sources.map(({ session, line }) => ({ session: library.conversations.find(({ id }) => id === session), line })).filter(({ session }) => session);
  if (!found.length) return [];
  const all = element("div", "sources");
  all.append(...found.map(({ session, line }) => {
    const said = [...session.turns, ...session.chat].find(({ id }) => id === line);
    const go = element("button", "source");
    go.type = "button";
    go.title = "Open this session";
    go.append(element("small", "", `${session.title}, ${shortDay.format(new Date(session.startedAt))}`), element("span", "", said?.text ?? session.notes?.summary ?? ""));
    go.addEventListener("click", () => openAt(session, line));
    return go;
  }));
  return [all];
}
function openAt(session, line) {
  show(session);
  tuck();
  const inTalk = session.chat.some(({ id }) => id === line);
  if (!line) return;
  if (inTalk || session.talk) look(inTalk ? "chat" : "words", false, () => pointAt(line));
  else showLine(line);
}

// What an answer changed in the session, with the new words where they are short, and a way back.
function changePart(conversation, message) {
  if (!message.before) return [];
  const parts = Object.keys(message.before);
  const box = element("div", `change${message.undone ? " is-undone" : ""}`);
  const names = parts.map((part) => PARTS[part]).join(", ");
  const top = element("div", "change-top");
  top.append(icon(message.undone ? "M9 7L4 12l5 5M4 12h10a5 5 0 0 1 0 10h-2" : TICK), element("b", "", message.undone ? `${names}: put back` : `${names} changed`));
  box.append(top);
  if (!message.undone) {
    const actions = element("div", "card-actions");
    const open = element("button", "button button-small", "Show it");
    open.type = "button";
    open.addEventListener("click", () => {
      look("work", false, () => {
        $("pane-work").scrollTop = 0;
        const at = parts[0] === "prompt" ? $("sketch").querySelector(".prompt-full") : parts[0] === "steps" ? $("work").querySelector(".step") : null;
        at?.scrollIntoView({ block: "center" });
      });
    });
    actions.append(open);
    if (lastChange(conversation) === message) {
      const back = element("button", "button button-small", "Undo");
      back.type = "button";
      back.addEventListener("click", () => {
        undo(conversation);
        redrawChanges(conversation);
        changed(conversation);
      });
      actions.append(back);
    }
    box.append(actions);
  }
  return [box];
}

// What stands under the last message: Hemi thinking, what went wrong, or the way to the results.
function chatTail(conversation) {
  if (conversation.asking) {
    const item = element("li", "turn message is-hemi chat-tail is-thinking");
    const badge = element("div", "turn-badge");
    badge.append($("hemi-face").content.cloneNode(true));
    const words = element("p", "turn-text");
    words.setAttribute("role", "status");
    words.append(element("b", "busy-word"), ...(conversation.looking ? [" Looking through your sessions"] : conversation.searching ? [" Looking it up"] : []));
    item.append(badge, words);
    return [item];
  }
  const messages = messagesOf(conversation);
  if (!messages.length) return [];
  const tail = element("li", "chat-tail chat-next");
  // Without an answer, also when the page was closed before it came, the question can be asked again.
  if (conversation.chatTrouble || messages.at(-1).by !== "hemi") {
    const again = element("button", "button button-small", "Try again");
    again.type = "button";
    again.addEventListener("click", () => answerIn(conversation));
    tail.append(element("p", "work-note", conversation.chatTrouble || "This has no answer yet."), again);
    return [tail];
  }
  const typed = messages.filter(({ by }) => by !== "hemi").reduce((sum, { text }) => sum + text.split(/\s+/).length, 0);
  // An event, a message or an answer from another session is a result of its own, and a search that is
  // offered comes first.
  const { cards = [], sources = [], web } = messages.at(-1);
  if (!conversation.talk || conversation.notes || conversation.doing || typed < FEW_WORDS || cards.length || sources.length || web) return [];
  const make = element("button", "button", "Turn into steps and a prompt");
  make.type = "button";
  make.id = "make";
  make.addEventListener("click", () => makeFrom(conversation));
  tail.append(make);
  return [tail];
}
function drawTail(conversation) {
  if (!conversation.talk && conversation !== shown) return;
  const list = chatList(conversation);
  for (const old of list.querySelectorAll(".chat-tail")) old.remove();
  list.append(...chatTail(conversation));
  drawBusy();
}
// The messages that changed something, again: what can be put back there is different now.
function redrawChanges(conversation, changes = ".change") {
  if (!conversation.talk && conversation !== shown) return;
  for (const item of [...chatList(conversation).children].filter((one) => one.querySelector(changes))) {
    const message = (conversation.talk ? conversation.turns : conversation.chat).find(({ id }) => id === item.dataset.turn);
    const again = drawMessage(conversation, message);
    again.classList.add("is-still");
    item.replaceWith(again);
  }
}

// The chat about a recorded session, in Hemi's window. Before the first question it says what
// can be asked, as buttons that ask it.
const ASKS = ["What did we decide?", "What is still open?", "Make the prompt shorter"];
let talkDrawn = "";
function drawTalk() {
  if (!canChat(shown) || shown.talk) {
    if (shown?.talk) drawTail(shown);
    talkDrawn = "";
    talkList.replaceChildren();
    return;
  }
  const now = JSON.stringify([shown.id, shown.chat.map(({ id, undone }) => [id, undone]), shown.asking, shown.chatTrouble, Boolean(shown.made.prompt)]);
  if (now === talkDrawn) return;
  // What was there stays as it is, so that only the new message moves.
  const [id] = talkDrawn ? JSON.parse(talkDrawn) : [];
  if (id !== shown.id || !talkDrawn) talkList.replaceChildren();
  talkDrawn = now;
  const here = new Set([...talkList.children].map((item) => item.dataset.turn));
  talkList.querySelector(".chat-start")?.remove();
  talkList.append(...shown.chat.filter((one) => !here.has(one.id)).map((one) => drawMessage(shown, one)));
  if (!shown.chat.length) {
    const first = element("li", "chat-start");
    const asks = element("div", "chat-asks");
    asks.append(...ASKS.filter((_, at) => at < 2 || shown.made.prompt).map((text) => {
      const go = element("button", "button button-small", text);
      go.type = "button";
      go.addEventListener("click", () => say(text));
      return go;
    }));
    first.append(element("p", "work-about", "Ask me anything about this session, or tell me what to change."), asks);
    talkList.append(first);
  }
  drawTail(shown);
}

// One message from the person. The first on the start screen begins a session that is saved in
// this browser like a recording is.
function say(text) {
  let conversation = canChat(shown) ? shown : null;
  if (conversation?.asking) return;
  const now = new Date();
  // The same box goes from the middle of the page to under the chat, and Hemi's big face becomes the
  // small one beside its first answer.
  if (!conversation) {
    document.documentElement.classList.add("to-chat");
    setTimeout(() => document.documentElement.classList.remove("to-chat"), 900);
  }
  morph(() => {
    if (!conversation) {
      conversation = library.start(now);
      conversation.talk = true;
      conversation.title = titleFrom(text);
      show(conversation);
    }
    const message = { id: crypto.randomUUID(), at: now.toISOString(), by: "you", text };
    // An "Undo" on an older answer stays where it is: only a newer change takes its place.
    if (conversation.talk) {
      conversation.turns.push({ ...message, by: undefined, speaker: "You", note: false });
      listFor(conversation).querySelectorAll(".chat-tail").forEach((old) => old.remove());
      listFor(conversation).append(drawMessage(conversation, conversation.turns.at(-1)));
    } else {
      conversation.chat.push(message);
      conversation.view = "chat";
    }
    if (conversation.talk) keepTyped(conversation);
    answerIn(conversation);
    fitAsk();
  }, !conversation);
}

// The chat after anything new in it: saved, drawn, and its end in sight.
function drawChat(conversation) {
  changed(conversation);
  if (conversation.talk) drawTail(conversation);
  if (conversation !== shown) return;
  drawView();
  refreshSend();
  toEnd();
}
// An answer of Hemi's. The older messages with `changes` in them are drawn again, because what can be
// done there is different now.
function addAnswer(conversation, answer, changes = "") {
  const message = { id: crypto.randomUUID(), at: new Date().toISOString(), by: "hemi", ...answer };
  if (conversation.talk) {
    conversation.turns.push({ ...message, speaker: "Hemi", note: false });
    drawTail(conversation);
  } else conversation.chat.push(message);
  if (changes) redrawChanges(conversation, changes);
  if (conversation.talk) listFor(conversation).append(drawMessage(conversation, conversation.turns.at(-1)));
  drawChat(conversation);
}

async function answerIn(conversation) {
  if (conversation.asking) return;
  const agreed = agreedSearch(conversation);
  if (agreed) return searchFor(conversation, agreed);
  conversation.asking = true;
  conversation.chatTrouble = "";
  tell("");
  drawChat(conversation);
  await whenWritten(conversation);
  // Deleted meanwhile: then nothing of it is sent, and there is nothing to add to.
  if (!library.conversations.includes(conversation)) return;
  const was = partsOf(conversation);
  const last = lastChange(conversation);
  const project = conversation.belongs && otherProjects(conversation).find(({ id }) => id === conversation.belongs.id);
  const others = library.kept.filter((one) => one !== conversation && one !== live);
  const got = await askHemi(conversation, project ? backgroundFor(project) : null, fetch, new Date(), {
    memory, sessions: others.filter(canLookIn),
    looking: () => {
      conversation.looking = true;
      if (conversation.talk || conversation === shown) drawTail(conversation);
    },
  });
  await whenWritten(conversation);
  conversation.asking = conversation.looking = false;
  if (!library.conversations.includes(conversation)) return;
  const fits = got.undo ? lastChange(conversation) === last : stillFits(conversation, was, got.change);
  const problem = got.problem ?? (fits ? "" : "Your results changed meanwhile, so this change was left out.");
  if (problem) {
    conversation.chatTrouble = problem;
    return drawChat(conversation);
  }
  if (got.undo) undo(conversation);
  const before = applyChange(conversation, got.change);
  // What the person wrote in this chat, and only that, decides what Hemi may remember about them.
  const typed = messagesOf(conversation).filter(({ by }) => by !== "hemi").map(({ text }) => text);
  const learned = learn(memory, got, { origin: "owner_request", words: typed, from: conversation.id });
  const unread = got.searched && !got.sources.length ? others.filter((one) => !canLookIn(one)).length : 0;
  addAnswer(conversation, {
    text: got.say, lines: got.lines, ...(before ? { before, undone: false } : {}),
    cards: got.cards, sources: got.sources, ...(got.web ? { web: got.web } : {}), learned: learned.kept.map(({ id }) => id), forgot: learned.gone.length, gone: learned.gone, asks: learned.asks,
    problem: learned.problem || (unread ? `Not looked in: ${unread === 1 ? "1 session" : `${unread} sessions`} that no AI has read yet. Open one and press Sum up first.` : ""),
    // Hemi was shown only what fits, so "forget everything" has not reached the rest.
    rest: learned.gone.length && learned.gone.length === got.knew ? memory.facts.length : 0,
  }, before || got.undo ? ".change" : "");
  if (got.make) makeFrom(conversation);
}

// The search that Hemi offered in `offer`, once the person has pressed for it or said yes. What came up
// is a new answer at the end of the chat. When it did not work, the card is there again and says so.
async function searchFor(conversation, offer) {
  const web = readSearch(offer.web);
  if (!web || conversation.asking) return;
  const saidYes = agreedSearch(conversation) === offer;
  offer.web = web;
  Object.assign(conversation, { asking: true, searching: offer.id, chatTrouble: "" });
  tell("");
  redrawChanges(conversation, ".is-search");
  drawChat(conversation);
  // The button that had the focus is gone. On a phone the box would bring up the keyboard.
  if (document.activeElement === document.body && matchMedia("(hover: hover)").matches) ask.focus({ preventScroll: true });
  const got = await searchWeb(conversation, offer);
  Object.assign(conversation, { asking: false, searching: null });
  if (!library.conversations.includes(conversation)) return;
  if (got.say) {
    offer.web.done = true;
    return addAnswer(conversation, { text: got.say, pages: got.pages, ...(got.check ? { check: true } : {}) }, ".looked");
  }
  Object.assign(offer.web, got);
  // Under a yes the chat says it, where it can be tried again. Otherwise it stands on the card.
  if (saidYes) conversation.chatTrouble = got.problem ?? noneLeft();
  redrawChanges(conversation, ".looked");
  drawChat(conversation);
  if (!saidYes && conversation === shown) chatList(conversation).querySelector(`[data-turn="${offer.id}"] .is-search`)?.scrollIntoView({ block: "nearest" });
}

// Turns a chat into results, the same way as a recording.
function makeFrom(conversation) {
  conversation.view = "work";
  readSession(conversation);
  if (conversation === shown) look("work");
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

const seenBefore = new WeakSet();
function show(conversation) {
  if (!conversation) return showRoom(chat);
  if (conversation !== shown) {
    // Results seen before come back almost at once: what is opened often should not be watched.
    if (shown?.notes) seenBefore.add(shown);
    app.classList.toggle("is-again", seenBefore.has(conversation));
    leave();
    chatOpen = inChat(conversation);
    $("pane-work").scrollTop = 0;
  }
  shown = conversation;
  room = null;
  home.replaceChildren(listFor(conversation));
  drawCleaned(conversation, []);
  stream.classList.add("has-turns");
  drawWork();
  // A fact or a session that one of its answers names can be gone by now, and a search can be over.
  redrawChanges(conversation, ".learned, .source, .looked, .is-search");
  title.textContent = conversation.title;
  title.disabled = Boolean(conversation.example);
  title.title = conversation.example ? "" : "Rename this session";
  title.hidden = false;
  document.querySelector(".bar").hidden = false;
  $("title-tag").textContent = "Example";
  $("title-tag").hidden = !conversation.example;
  $("title-edit").hidden = true;
  // The example is Hemi's, not the person's: it can be read and its prompt taken along, and
  // there is nothing to rename, change, save or delete.
  $("bar-actions").hidden = Boolean(conversation.example);
  app.classList.toggle("is-example", Boolean(conversation.example));
  drawSave();
  showPreview("");
  drawSide();
  drawComposer();
  stream.scrollTop = stream.scrollHeight;
  toEnd();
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
    const gone = tool("Delete this session", BIN, () => deleteSession(conversation));
    gone.classList.add("side-delete");
    item.append(button, gone);
    return item;
  }));
  $("clear").toggleAttribute("aria-current", room === chat);
  $("search").hidden = all.length < 4 && !query;
  const none = $("no-conversations");
  none.hidden = found.length > 0;
  none.textContent = all.length
    ? "No session has those words."
    : "Nothing yet. Your first recording appears here.";
  // Say plainly when something listed will be forgotten, and what to do about it.
  $("not-kept").hidden = !canKeep || !all.some((conversation) => conversation !== live && conversation.turns.length && !conversation.kept);
  $("may-forget").hidden = !library.kept.length || !mayForget(navigator.userAgent, navigator.standalone === true);
  // Where this list is out of sight, the first screen leads back to the newest session.
  const last = all.find((conversation) => library.kept.includes(conversation));
  $("last-session").hidden = !last;
  $("last-session").textContent = last ? `Last session: ${last.title}` : "";
}
$("last-session").addEventListener("click", () => show([...library.kept].sort((a, b) => b.startedAt.localeCompare(a.startedAt))[0]));
$("search").addEventListener("input", drawSide);

// While a conversation is live a name is a guess, and Hemi may change its mind about an
// earlier line. These are the lines whose name is not settled yet. They are marked on screen
// and never stored that way: the mark belongs to this moment, not to the words.
const unsure = new WeakSet();

// When Hemi is not sure whose voice it is, it names nobody rather than guess.
function nameTurn(item, turn) {
  if (!item.querySelector(".turn-name")) return;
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
  if (conversation.talk) return drawMessage(conversation, turn);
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
  const words = element("p", "turn-text", wordsShown(conversation, turn));
  const tools = element("span", "turn-tools");
  tools.append(
    tool("Fix this line", "M4 20h4L19 9l-4-4L4 16zM13 7l4 4", () => fixLine(conversation, turn, item)),
    tool("Delete this line", BIN, () => deleteLine(conversation, turn, item)),
  );
  name.disabled = Boolean(conversation.example);
  who.append(name, time, ...(conversation.example ? [] : [tools]));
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

function stopIfAsked(text) {
  if (!SAID_STOP.test(text.trim()) || app.dataset.state !== "listening") return false;
  // They would rather not, so nothing is saved or read by an AI unless a person presses for it.
  // Set before stopping, because the end of the recording looks at both.
  told = null;
  refused = true;
  hemi.stop().catch(() => tell(noAnswer));
  tell(`Someone said stop, so Hemi stopped listening.${willRead() ? " The words don't go to an AI unless you press Sum up." : ""}${canKeep ? " They are not saved unless you press Save." : ""}`, true);
  return true;
}

function hear(message) {
  // Like a recorder: everything from one press of the button to the next is one session,
  // however long the pauses for thought in between.
  if (!live) live = startConversation(new Date(message.at));
  liveKey = message.conversation;
  // Which lines there were, so that one the person deletes does not come back at the end.
  (live.heard ??= []).push(message.id);
  const turn = addLine(live, { at: message.at, speaker: message.speaker, text: message.text, utterance: message.id });
  if (message.guess) {
    unsure.add(turn);
    redrawNames(live, [turn]);
  }
  showPreview("");
  changed(live);
  // After the line is in its session, because stopping can end that session at once.
  stopIfAsked(message.text);
}

// Online every finished session is saved in this browser by itself, except one that ended because
// someone said stop.
let refused = false;
function keepFinished(conversation) {
  if (!canKeep || refused || conversation.kept || !conversation.turns.length || !library.conversations.includes(conversation)) return;
  if (!library.keepOne(conversation)) tell("This browser could not save this session. It may be out of room, or a private window. Download it to keep it.");
  drawKeeping();
}

// What someone typed is their own, so it is saved whatever was said in a recording before it.
function keepTyped(conversation) {
  if (canKeep && !conversation.kept && !library.keepOne(conversation)) tell("This browser could not save this chat. It may be out of room, or a private window. Download it to keep it.");
  if (conversation === shown) drawSave();
  drawKeeping();
}

// The whole recording has been written down. These words replace the live ones, which were cut
// at every pause and are often wrong. What the person did to the live lines meanwhile stays:
// names they gave, lines they fixed or deleted, and notes they typed.
const sessions = new Map(); // recording id -> the session it belongs to
let forgottenUntil = 0; // when the person last deleted the session being recorded
function rewrite(message) {
  const conversation = live ?? sessions.get(message.recording) ?? null;
  sessions.delete(message.recording);
  const before = new Map(conversation?.turns.filter((turn) => turn.utterance).map((turn) => [turn.utterance, turn]));
  const heardLive = new Set(conversation?.heard);
  const lines = [];
  for (const line of message.turns) {
    if (Date.parse(line.at) < forgottenUntil) continue;
    const { text } = line;
    if (!text) continue;
    const from = line.from.map((id) => before.get(id)).filter(Boolean);
    const touched = from.some((turn) => turn.fixed) || line.from.some((id) => heardLive.has(id) && !before.has(id));
    // A line the person fixed or deleted: their version of that moment stays as it is.
    if (touched) { lines.push(...from); continue; }
    const renamed = from.find((turn) => turn.renamed);
    lines.push({
      id: crypto.randomUUID(), at: line.at, speaker: renamed?.speaker ?? from.find((turn) => turn.speaker)?.speaker ?? line.speaker,
      text, note: false, utterance: line.from[0], ...(renamed ? { renamed: true } : {}),
    });
  }
  if (!lines.length) {
    if (conversation?.turns.length) due = conversation;
    else {
      tell(recorded && recorded < 3
        ? "That was only a second or two, so there was nothing to write down. Record again, talk, then press the red button."
        : "Hemi didn't catch any words that time. Record again, a little closer to the microphone.", true);
    }
    return;
  }
  const to = conversation && library.conversations.includes(conversation) ? conversation : startConversation(new Date(lines[0].at));
  // Typed notes go back to where they were typed.
  for (const note of to.turns.filter((turn) => !turn.utterance)) {
    const after = lines.findIndex((line) => line.at > note.at);
    lines.splice(after < 0 ? lines.length : after, 0, note);
  }
  to.turns = lines;
  if (!to.named) to.title = titleFrom(to.turns[0].text);
  lists.delete(to.id);
  live = to;
  due = to;
  if (!shown || to === shown) show(to);
  changed(to);
}

// A recording that is not written down yet: the page restarted, or the cloud did not answer.
let left = null;
function drawLeft() {
  $("left").hidden = !left || app.dataset.state !== "idle";
  if (!left) return;
  const about = `${left.text ? `${left.text} ` : ""}Hemi still has the recording from ${clock.format(new Date(left.startedAt))}, ${length(left.seconds)} long. It is on this device only.`;
  $("left-text").textContent = about;
}
$("left-write").addEventListener("click", () => {
  const { id } = left;
  left = null;
  told = willRead() ? { claude: usesClaude() } : null;
  tell("");
  hemi.rewrite(id).catch(() => tell(noAnswer));
});
$("left-delete").addEventListener("click", async () => {
  const { id } = left;
  if (!await confirm("Delete this recording?", "It was never written down, so what was said in it will be gone for good.", "Delete it")) return;
  left = null;
  sessions.delete(id);
  drawLeft();
  hemi.discard(id).catch(() => {});
});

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
  openFrom(dialog);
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
      turn.fixed = true;
      delete turn.heard;
      if (conversation.turns[0] === turn && !conversation.named) {
        conversation.title = titleFrom(fixed);
        if (conversation === shown) $("title").textContent = conversation.title;
      }
      changed(conversation);
    }
    words.textContent = wordsShown(conversation, turn);
    box.replaceWith(words);
    drawCleaned(conversation, []);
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

const written = () =>
  asText(shown, (at) => day.format(at), (at) => clock.format(at), shown.notes ? notesText(shown.notes) : "");

$("copy").addEventListener("click", async () => {
  if (!shown) return;
  try {
    await navigator.clipboard.writeText(written());
    worked($("copy"));
    tell("Copied. Paste it anywhere.", true, true);
  } catch {
    tell("This browser did not let Hemi copy. Use Download instead.");
  }
});

// The window of a prompt, for whichever AI the person uses. Hemi sends nothing. The person opens the AI
// with it or copies it, after saying that the others who spoke agreed.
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
  if (!shown.turns.length) return tell("There is nothing in this session yet.", true, true);
  if (isWriting(shown)) return tell("Hemi is still writing your prompt.", true, true);
  openPrompt(shown);
});
// The prompt put together here, on this device, from the words and what the rules found in them.
const ownPrompt = (conversation) => handOff(conversation, (at) => day.format(at), (at) => clock.format(at), notesAsText(workOut(conversation.turns)));
// The session's prompt: the one Hemi's AI wrote, or else the one from this device, which that AI can tidy.
function openPrompt(conversation) {
  const { prompt } = conversation.made;
  openHand(prompt || ownPrompt(conversation), "Your prompt", !prompt && !conversation.unread && canTidy);
}
// Shows a prompt to read, change and take to an AI.
function openHand(prompt, name, tidyToo = false) {
  $("hand-title").textContent = name;
  $("hand-text").value = prompt;
  // Nobody spoke in the example, and someone who talked alone has nobody to ask.
  const sure = Boolean(shown?.example) || nobodyElse(shown);
  handAgreed.checked = sure;
  handAgreed.closest("label").hidden = sure;
  $("hand-done").hidden = true;
  $("hand-tidy-row").hidden = !tidyToo;
  drawHandOff();
  // The browser goes to Close, not into the text, or a phone would open its keyboard over the buttons.
  openFrom(hand);
  hand.scrollTop = $("hand-text").scrollTop = 0;
}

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
  done.textContent = answer.problem ?? `${usesClaude() && answer.by === "gemma" ? `${NOT_CLAUDE} ` : ""}Hemi's AI rewrote the top part. Read it before you use it: it can get things wrong.`;
});

async function takeAway(event, words, button) {
  if (!handAgreed.checked) return event.preventDefault();
  const done = $("hand-done");
  done.hidden = false;
  try {
    await navigator.clipboard.writeText($("hand-text").value);
    if (button) worked(button);
    done.textContent = words;
  } catch {
    done.textContent = "This browser did not let Hemi copy. Select the prompt above and copy it yourself.";
  }
}
$("hand-copy").addEventListener("click", (event) => takeAway(event, "Copied. Paste it into your AI.", $("hand-copy")));

// Saving a session that was not saved by itself (`keepFinished`), such as one where someone said stop.
function drawSave() {
  $("save").hidden = !canKeep || !shown || shown === live || (shown.kept && !$("save").classList.contains("is-done"));
}
$("save").addEventListener("click", () => {
  if (!shown || shown.kept) return;
  if (!shown.turns.length) return tell("There is nothing in this session to save yet.", true, true);
  if (!library.keepOne(shown)) return tell("This browser did not let Hemi save it. Private windows often block that. Download it instead.");
  worked($("save"), drawSave);
  drawSide();
  drawKeeping();
  tell("Saved on this device only. It stays until you delete it.", true, true);
});

$("download").addEventListener("click", () => {
  if (!shown) return;
  saveFile(new Blob([written()], { type: "text/plain" }), fileName(shown));
});
function saveFile(blob, name) {
  const link = element("a");
  link.href = URL.createObjectURL(blob);
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

$("delete").addEventListener("click", () => shown && deleteSession(shown));
async function deleteSession(conversation) {
  const where = conversation.kept ? "It will be deleted from this device for good." : "It will be gone for good.";
  const stays = memory.facts.some(({ from }) => from === conversation.id) ? " What Hemi remembers about you from it stays under Memory." : "";
  const answers = library.conversations.some((other) => messagesOf(other).some(({ sources = [] }) => sources.some(({ session }) => session === conversation.id)));
  if (!await confirm("Delete this session?", `${where}${stays}${answers ? " Hemi's answers about it in other chats stay there." : ""}`, "Delete it")) return;
  forgetConversation(conversation);
  library.remove(conversation);
  if (conversation === shown) {
    chatOpen = false;
    show(null);
  } else drawSide();
  if (shown) redrawChanges(shown, ".source");
  drawKeeping();
}
// A session saved or deleted in another tab is listed or gone here too. Without this, saving
// here would bring a deleted one back.
addEventListener("storage", (event) => {
  if (!canKeep || (event.key !== null && event.key !== SAVED)) return;
  for (const gone of library.sync()) forgetConversation(gone);
  if (shown && !library.conversations.includes(shown)) show(null);
  else drawSide();
  if (shown) redrawChanges(shown, ".source");
  drawKeeping();
});

function forgetConversation(conversation) {
  lists.delete(conversation.id);
  if (conversation === due) due = null;
  if (conversation === live) {
    live = null;
    // What was said before this must not come back when the recording is written down.
    forgottenUntil = Date.now();
  }
  for (const [id, session] of sessions) {
    if (session !== conversation) continue;
    sessions.delete(id);
    if (left?.id === id) left = null;
    hemi.discard?.(id).catch(() => {});
    drawLeft();
  }
  if (conversation === buildHome) buildHome = null;
}

// Where the sound and the words go

// Words come from the cloud unless the person changes it: nothing to download, far fewer mistakes. A
// line under the microphone says that sound goes to Cloudflare and which AI reads the words. A
// switch in the sidebar keeps the sound here instead, and then no AI reads anything without a
// press. Every line that says where things go must follow it.
const deviceSwitch = $("on-device");
const usesCloud = () => canCloud && hemi.cloud();
function drawKeeping() {
  const inCloud = usesCloud();
  const claude = usesClaude();
  deviceSwitch.setAttribute("aria-checked", String(!inCloud));
  $("cloud-line").hidden = !inCloud;
  // One short line here. Where the sound and the words go in full is behind "Privacy" in the sidebar.
  $("cloud-line").textContent = !canTidy ? "" : claude ? "Claude reads the words" : "An AI reads the words";
  // The larger speech model only matters where this device writes the words.
  if (hemi.canBetterEars) $("ears-row").hidden = inCloud;
  const about = [inCloud
    ? "While you talk, and once more after Stop, the sound goes to Cloudflare, which turns it into words with Whisper and keeps nothing."
    : "Sound stays on this device."];
  // Online, the sound is on this device until its words are written down.
  if (hemi.records) about.push("The recording is deleted from this device once it is written down, or when you open Hemi a day later.");
  if (canTidy) {
    const reader = claude ? "through Cloudflare to Claude at Anthropic, which keeps them for 30 days" : "to Hemi's AI on Cloudflare, which keeps nothing";
    about.push(inCloud
      ? `Then the words go ${reader}, for the summary, the prompt and a first version. If someone says stop, they do not.`
      : `The words go ${reader}, only when you press Sum up or Tidy.`);
  }
  if (canTidy) {
    about.push(`What you type in a chat goes ${claude ? "through Cloudflare to Claude at Anthropic, which keeps it for 30 days" : "to Hemi's AI on Cloudflare, which keeps nothing"}, with the day and time where you are. In a session, its words and summary go along with each question, and only when you send one. When you ask about an earlier session, this device looks for it, and the few lines that fit go along too.`);
    if (memory.available) about.push("Hemi remembers what you tell it about yourself in a chat, and shows it each time. After a recording of one voice, its AI looks for such facts too, and Hemi asks you before it keeps one. What Hemi remembers about you is kept in this browser until you delete it. What fits goes along with a chat message, and when Hemi writes your prompt. You can see it, change it or switch it off under Memory.");
    about.push("An event or a message that Hemi prepares goes to your calendar or mail, such as Google's, only when you press its button.");
    about.push(`When Hemi offers to search the web, only the words on its card go to Linkup, a search service that keeps nothing, and only after your yes. ${claude ? "Claude" : "Hemi's AI"} then reads what came up.`);
  }
  about.push("Opening Claude or ChatGPT with your prompt puts it in the link, so Anthropic or OpenAI receives it and this browser's history keeps it.");
  if (canKeep && canTidy) about.push("When you talk, the names of your projects and a few words about each go along, so Hemi can tell which one you mean. You can see and delete what it knows about a project.");
  about.push("Hemi doesn't speak, so tell the people around you before you record them.");
  about.push(canKeep
    ? "Finished sessions are saved in this browser, only on this device, until you delete them. One where someone said stop is not saved unless you press Save."
    : "Sessions are forgotten when you close this page.");
  if (canKeep && mayForget(navigator.userAgent, navigator.standalone === true)) about.push("This device's browser erases everything a website has saved when you have not opened that website for seven days. Download what you want to keep for longer.");
  // A voice someone added is kept until it is deleted, so the note must not say nothing is.
  if (canKeep && !$("voices").hidden) about.push("A voice added under Voices stays on this device until you delete it.");
  $("side-foot").replaceChildren(...about.map((one) => element("p", "", one)));
  $("dock-note").textContent = canBuild ? "What Hemi hears stays on this device."
    : canTidy ? "What you type goes to Hemi's AI when you send it."
      : "What you type stays on this device.";
}

for (const way of ["open-privacy", "cloud-line"]) {
  $(way).addEventListener("click", () => {
    openFrom($("privacy"));
    // The browser scrolls to the button it focuses, which is under the text.
    $("privacy").scrollTop = 0;
  });
}
deviceSwitch.addEventListener("click", async () => {
  if (app.dataset.state && app.dataset.state !== "idle") return tell("Stop listening first, then change this.");
  if (usesCloud()) {
    const yes = await confirm(
      "Keep sound on this device?",
      `Nothing Hemi hears is sent anywhere then. Hemi downloads its own speech model the next time you listen (about ${hemi.download} MB, once) and gets about twice as many words wrong. Words appear while you talk.`,
      "Keep it here",
    );
    if (yes) hemi.setCloud(false);
  } else {
    hemi.setCloud(true);
    tell(usesCloud()
      ? "Sound goes to Cloudflare to be written down from now on, and isn't stored there. Tell the people with you."
      : "The free cloud allowance is used up for today. Hemi uses the cloud again tomorrow.", true);
  }
  drawKeeping();
});
// The cloud stopped answering or its free day ran out, and Hemi went back to this device.
addEventListener("hemi-cloud", drawKeeping);

function receive(message) {
  switch (message.type) {
    case "state": setState(message.state); break;
    case "preview": showPreview(message.text); break;
    case "heard": hear(message); break;
    case "named": settleName(message); break;
    // A long silence ends a conversation for Hemi's ears. The session goes on until Stop.
    case "ended":
      liveKey = null;
      if (app.dataset.state === "idle") { lastHeard = live ?? lastHeard; live = null; }
      drawSide();
      break;
    case "recorded":
      recorded = message.seconds;
      // The button's glow and Hemi's face follow the sound, so people see that they are heard.
      app.style.setProperty("--level", Math.min(1, Math.sqrt((message.level ?? 0) * 3)).toFixed(2));
      drawHearing();
      break;
    case "speech": showSpeech(message.on); break;
    case "live":
      liveOver = !message.on;
      if (liveOver && stream.classList.contains("has-turns")) tell(NO_LIVE_WORDS, true);
      drawHearing();
      break;
    case "rewritten": rewrite(message); break;
    case "unfinished":
      left = message;
      if (live) sessions.set(message.id, live);
      drawLeft();
      break;
    // A few words that are not written down, looked at only for someone saying stop.
    case "aside": stopIfAsked(message.text); break;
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
    begin();
  }
});

// Listening starts on one press, with no question on the screen: Hemi makes its sound and
// the red button shows for as long as it listens. Hemi has no voice, so it never speaks. Where the
// sound and the words go is written under the button, before and during the recording.
function begin(opened = null) {
  if ($("ready").open) $("ready").close();
  told = willRead() ? { claude: usesClaude() } : null;
  due = null;
  refused = false;
  // Each recording is a session of its own, so the transcript starts empty.
  live = null;
  liveKey = null;
  chatOpen = false;
  if (shown || room !== chat) show(null);
  home.replaceChildren();
  stream.classList.remove("has-turns");
  recorded = 0;
  app.style.setProperty("--level", 0);
  setState("starting");
  unlockChimes();
  hemi.start(opened).catch(() => {
    setState("idle");
    tell(noAnswer);
  });
}

// A link that ends in ?listen, such as from an iPhone's Action button. One made in this browser
// (action.js) starts by itself where the browser allows that. Everywhere else, and until it has
// worked, the whole screen is one button. Hemi never starts by itself without its sound, because
// the sound is what tells the people nearby.
async function beginFromLink(code) {
  const waiting = setTimeout(() => $("ready").showModal(), 500);
  if (!hemi.microphone || !isOwnLink(code, localStorage)) return;
  let opened;
  try {
    opened = await hemi.microphone();
  } catch {
    return; // Not allowed, so the tap decides.
  }
  if (app.dataset.state === "idle" && await unlockChimes() && app.dataset.state === "idle") {
    clearTimeout(waiting);
    begin(opened);
  } else {
    opened.getTracks().forEach((track) => track.stop());
  }
}
$("tap-start").addEventListener("click", () => begin());

// How to set the Action button up, for iPhones only.
$("action-button").hidden = !(canTidy && isIPhone(navigator.userAgent));
$("action-button").addEventListener("click", () => {
  $("settings").close();
  $("action-copied").textContent = "";
  openFrom($("action"));
});
$("action-copy").addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(actionLink(location.href, localStorage));
    $("action-copied").textContent = "Copied.";
    worked($("action-copy"));
  } catch {
    $("action-copied").textContent = "This browser did not let Hemi copy the link.";
  }
});

const wordsOf = (text) => text.toLowerCase().replace(/[^a-z' ]/g, "").split(/\s+/).filter(Boolean);
// Anyone nearby can end the listening by saying so. This is the one thing overheard speech
// may do, because it only ever makes Hemi hear less.
const SAID_STOP = /^(hey |ok |okay )?(hemi[,.]? )?(please )?stop( listening| recording| it)?( please)?( hemi)?[.!]*$/i;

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
  send.disabled = (sending() === "build" && buildState !== "idle") || (sending() === "chat" && Boolean(shown?.asking)) || !ask.value.trim();
}

// What sending does depends on what is on screen. On the Mac, typed words are a conversation
// to build from. Online they are a message to Hemi, about the session on screen or something new.
// Where there is no server to answer, as in the iPhone app, they are added to the session as a note.
function sending() {
  if (canBuild) return "build";
  if (canTidy) return "chat";
  return shown ? "note" : "new";
}

// Whether Chat was pressed on the opening screen, which turns the circle into the typing box.
let chatOpen = false;
function drawComposer() {
  const how = sending();
  ask.placeholder = {
    build: "Type a conversation to build, like  Ana: what if it split the bill?",
    note: "Add a note, or paste a conversation like  Ana: what if it split the bill?",
    new: "Type or paste an idea, your notes or a conversation",
    chat: "What’s on your mind?",
  }[how];
  // Once there is something on screen to answer, the box is one slim line that says Reply,
  // with a small reminder under it in place of the project menu.
  const turns = stream.classList.contains("has-turns");
  const slim = how !== "build" && turns;
  // Whatever leaves the start screen ends the tutorial.
  if (shown || chatOpen || app.dataset.state !== "idle") tour(null);
  // The circle with the three buttons is on the opening screen, under every session, and is the
  // record button while Hemi listens. The typing box takes its place when Chat is pressed.
  const busy = app.dataset.state !== "idle";
  const solo = onlyChat(shown);
  const orb = hearingWanted(app.dataset.state) || (!chatOpen && (Boolean(shown) || (room === chat && !turns)));
  app.classList.toggle("is-orb", orb);
  app.classList.toggle("is-home", !turns && !chatOpen && !busy);
  // A session, or listening that has not heard a line yet, is shown as two windows: the
  // transcript, and Hemi listening, thinking and then showing what it made.
  const split = (Boolean(shown) && !solo) || (busy && !turns);
  app.classList.toggle("is-chat", solo);
  app.classList.toggle("is-chatting", !orb && !busy && how === "chat");
  const was = app.classList.contains("is-split");
  const faces = [$("welcome").querySelector(".face"), $("now-face")];
  const from = faces[was ? 1 : 0].getBoundingClientRect();
  app.classList.toggle("is-split", split);
  $("divide").hidden = !split;
  $("pane-work").hidden = !split;
  drawHearing();
  if (split !== was && !solo && !shown?.talk) glide(faces[split ? 1 : 0], from);
  // Chat was pressed and nothing has been said yet: the box stands where the circle was.
  app.classList.toggle("is-fresh", !turns && chatOpen);
  $("composer").classList.toggle("is-slim", slim);
  // Who reads a chat is said before its first message, too.
  const says = slim || (how === "chat" && chatOpen);
  $("dock-row").hidden = !says && !MODELS_CONNECTED;
  $("dock-ai").hidden = !says;
  ask.rows = slim ? 1 : 2;
  if (slim) ask.placeholder = how === "note" ? "Add a note" : shown?.talk ? "Message Hemi" : "Ask about this, or change it";
  if (how === "chat") $("dock-ai").textContent = readsChat();
  const label = { build: "Build from this conversation", note: "Add to this conversation", new: "Add this", chat: "Send to Hemi" }[how];
  ask.labels[0].textContent = label;
  send.setAttribute("aria-label", label);
  fitAsk();
}

if (!canBuild) {
  $("example").hidden = true;
  document.body.classList.add("is-online");
}
$("cloud-row").hidden = !canCloud;

// Better ears: a larger speech model for computers, off unless the person chooses it. The
// setting lives in browser.js; the ears are fetched once per page, so a change waits for the
// next time the page is opened, and the page says so.
const earsChoice = window.hemiDemo ?? (online ? await import("./browser.js") : {});
const earsSwitch = $("ears");
$("ears-row").hidden = earsChoice.canBetterEars !== true || usesCloud();
if (earsChoice.canBetterEars === true) {
  earsSwitch.setAttribute("aria-checked", String(earsChoice.betterEars() === true));
  earsSwitch.addEventListener("click", () => {
    $("settings").close();
    const on = earsSwitch.getAttribute("aria-checked") !== "true";
    earsChoice.setBetterEars(on);
    earsSwitch.setAttribute("aria-checked", String(on));
    tell(on
      ? "Better ears are on from the next time you open Hemi. The first time, they download 660 MB to this computer."
      : "Hemi goes back to its usual ears the next time you open it.");
  });
}

// The box is as high as what is written in it. While it is not on screen it has no height to measure.
function fitAsk() {
  ask.style.height = "";
  if (ask.scrollHeight) ask.style.height = `${ask.scrollHeight}px`;
  refreshSend();
}
ask.addEventListener("input", fitAsk);
addEventListener("resize", fitAsk);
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
  for (const line of lines) for (const words of inPieces(line.text)) addLine(into, { ...line, text: words.trim(), at });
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
  if (how === "build") return openFrom(agreeBuild);
  const text = ask.value.trim();
  if (how === "chat" && isMessage(text)) {
    ask.value = "";
    fitAsk();
    return say(text);
  }
  // On a phone a note would land in the window that is not on screen. After a first text comes
  // the button that sums it up, which is in the other one.
  // Online a pasted conversation is not a message: it joins the session, or begins one.
  const joins = how === "note" || (shown && !shown.talk && !shown.example);
  const into = addTyped(ask.value, joins ? shown : null);
  if (into) {
    into.view = joins ? "words" : "work";
    if (canTidy) {
      if (!joins) keepTyped(into);
      look(into.view);
    }
    drawView();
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

// Back to the start screen. A new session begins only when something there is pressed, so an empty one is never opened here.
function goToStart() {
  closeMenus();
  tuck();
  if (app.dataset.state !== "idle") {
    if (live) show(live);
    return tell(app.dataset.state === "writing"
      ? "Hemi is still writing down what you said. One moment."
      : "Hemi is still listening. Press the red button first.", true, true);
  }
  chatOpen = false;
  showRoom(chat);
  tell("");
}
for (const id of ["clear", "conversations-title", "new", "plus"]) $(id).addEventListener("click", goToStart);

// The choices. Which AI a prompt opens in is in Settings. The model with its effort, and how freely
// Hemi may act, are menus under the typing box that stay hidden until a model is connected.
const choices = readChoices(ownStorage());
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
  saveChoices(ownStorage(), choices);
  drawChoices();
  redraw();
}
function drawChoices() {
  $("model-name").textContent = nameOfChoice(MODELS, choices.model);
  $("effort-name").textContent = nameOfChoice(EFFORTS, choices.effort);
  $("mode-name").textContent = nameOfChoice(MODES, choices.mode);
  $("hand-ais").replaceChildren(...openLinks(() => $("hand-text").value, takeAway));
  for (const link of $("hand-ais").children) link.classList.add("hand-go");
  drawHandOff();
}
$("partner").append(...PARTNERS.map((one) => new Option(one.name, one.id)));
$("partner").value = choices.partner;
$("partner").addEventListener("change", () => {
  choices.used = $("partner").value;
  choose("partner", $("partner").value, () => shown && drawWork());
});
$("open-settings").addEventListener("click", () => {
  tuck();
  openFrom($("settings"));
});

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

for (const id of ["model-button", "mode-button"]) $(id).hidden = !MODELS_CONNECTED;
makeMenu($("model-button"), $("model-menu"), drawModelMenu);
makeMenu($("mode-button"), $("mode-menu"), drawModeMenu);
drawChoices();

// The opening screen is one circle with three round buttons in it. Record and Talk with Hemi sit
// where the face's eyes are, and Type sits under them.
$("listen-big").addEventListener("click", () => mic.click());
// The line under the face is empty until there is something to say. Talking with Hemi is not
// connected, so pressing its button says so for a moment, without a message box.
let soonTimer;
$("talk-big").addEventListener("click", () => {
  const soon = "Talking with Hemi is coming soon.";
  if (shown) return tell(soon, true, true);
  tour(null);
  $("welcome-line").textContent = soon;
  clearTimeout(soonTimer);
  soonTimer = setTimeout(() => { $("welcome-line").textContent = ""; }, 2400);
});

// The tutorial: one hello and one step for each button. It opens by itself the first time a device
// opens Hemi and again from Settings, and pressing one of the real buttons ends it.
const TOUR = [
  { title: "What’s on your mind?", text: "Record an idea or conversation. Hemi turns it into a summary, next steps, and a ready-to-use prompt.", next: "Show me how", example: true },
  { button: "listen-big", title: "Press to record", text: "Then just talk. Press the red button when you are done, and Hemi does the rest. With other people? Ask them first.", next: "Next" },
  canTidy
    ? { button: "chat-big", title: "Or chat with Hemi", text: "Type what you’re thinking. Hemi asks the right questions, then writes your prompt.", next: "Next" }
    : { button: "chat-big", title: "Or type it", text: "Type or paste an idea, your notes or a conversation.", next: "Next" },
  { button: "talk-big", title: "Talk with Hemi", text: "Coming soon. For now this button only holds its place.", next: "Got it", example: true },
];
const TOURED = "hemi.tour";
function toured() {
  try { return localStorage.getItem(TOURED) !== null; } catch { return false; }
}
function tour(at) {
  const step = TOUR[at];
  const was = app.classList.contains("is-tour");
  if (!step && !was) return;
  const face = $("welcome").querySelector(".face");
  const from = face.getBoundingClientRect();
  app.classList.toggle("is-tour", Boolean(step));
  $("tour").hidden = !step;
  $("tour").classList.toggle("is-first", !was);
  for (const { button } of TOUR) if (button) $(button).classList.toggle("is-now", button === step?.button);
  if (!step) {
    $("tour").replaceChildren();
    glide(face, from);
    try { localStorage.setItem(TOURED, "seen"); } catch { /* Shown again next time. */ }
    return;
  }
  const press = (label, className, act) => {
    const button = element("button", className, label);
    button.type = "button";
    button.addEventListener("click", act);
    return button;
  };
  const go = element("div", "tour-go");
  const next = press(step.next, "button button-main", () => tour(at + 1 < TOUR.length ? at + 1 : null));
  go.append(next);
  if (step.example) go.append(press("Try an example", "button", () => show(exampleTalk())));
  const end = element("div", "tour-end");
  end.append(element("span", "", `${at + 1} of ${TOUR.length}`));
  if (at + 1 < TOUR.length) end.append(press("Skip", "link", () => tour(null)));
  $("tour").replaceChildren(element("h2", "", step.title), element("p", "", step.text), go, end);
  // The face moves with the words, and never jumps.
  glide(face, from);
  if (was) next.focus({ preventScroll: true });
}
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !document.querySelector("dialog[open]")) tour(null);
});
$("show-tour").addEventListener("click", () => {
  $("settings").close();
  goToStart();
  if (app.dataset.state === "idle") tour(0);
});

if (!canTidy) {
  $("chat-big").title = "Type";
  $("chat-big").setAttribute("aria-label", "Type");
}
$("chat-big").addEventListener("click", () => {
  // The example is not the person's, so what they type begins a session of their own.
  if (shown?.example) goToStart();
  if (canChat(shown)) return look(shown.talk ? "words" : "chat", true);
  openChat(true);
});
// Typing turns the circle into the typing box, and putting the empty box away turns it back.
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
function putAway() {
  // Under a chat the box is where the next message goes, so it stays.
  if (chatOpen && !ask.value && !inChat(shown) && (shown || app.classList.contains("is-fresh"))) openChat(false);
}
ask.addEventListener("keydown", (event) => {
  if (event.key === "Escape") putAway();
});
// A press on the empty space around the box does the same, for phones.
$("top").addEventListener("pointerdown", (event) => {
  // Not a press on something of its own, such as a line's button: the change would swallow it.
  if (!event.target.closest(".dock, button, a, input, textarea, .pane-work")) putAway();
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

// What Hemi remembers about the person.
const memoryOnPage = memoryWindow({
  memory, confirm, openProject,
  sessionOf: (id) => library.conversations.find((one) => one.id === id),
  projects: () => projectsIn(library.kept),
  // The rows in a chat say what Hemi remembers, so they follow.
  changed: () => shown && redrawChanges(shown, ".learned"),
});
function openMemory() {
  tuck();
  memoryOnPage.open();
}
$("open-memory").hidden = !canTidy;
$("open-memory").addEventListener("click", openMemory);
$("known").addEventListener("close", memoryOnPage.refresh);
addEventListener("storage", (event) => {
  if (event.key !== null && event.key !== MEMORY) return;
  memory.sync();
  memoryOnPage.refresh();
  if (shown) redrawChanges(shown, ".learned");
});

// The face in the top bar opens and closes the sidebar. On a wide screen the sidebar starts
// open beside the chat. Up to 900 pixels wide it starts closed and slides over the chat.
function setSide(open) {
  app.dataset.side = open ? "open" : "closed";
  $("open-side").setAttribute("aria-expanded", String(open));
}
setSide(!narrow.matches);
narrow.addEventListener("change", () => setSide(!narrow.matches));
$("open-side").addEventListener("click", () => setSide(app.dataset.side !== "open"));
$("scrim").addEventListener("click", () => setSide(false));
drawer($("side"), () => narrow.matches && app.dataset.side === "open", () => setSide(false));

// Claude for the owner. Only app?claude shows this, or a browser that already holds the code.
const claudeSwitch = $("claude");
const claudeCode = $("claude-code");
const tidyNote = $("hand-tidy-note").textContent;
function drawClaude() {
  $("claude-row").hidden = !canTidy || !usesClaude();
  claudeSwitch.setAttribute("aria-checked", String(usesClaude()));
  $("hand-tidy-note").textContent = usesClaude()
    ? "Sends these words through Cloudflare to Anthropic, where Claude rewrites them as a clear prompt. Anthropic keeps them for 30 days. If Claude cannot answer, Gemma on Cloudflare does, and keeps nothing."
    : tidyNote;
  drawKeeping();
  drawWork();
}
claudeSwitch.addEventListener("click", () => {
  $("settings").close();
  forgetCode();
  drawClaude();
  tell("Gemma writes the summaries and prompts again. To use Claude, open the app with ?claude at the end of its address.", true);
});
$("claude-form").addEventListener("submit", async (event) => {
  if (event.submitter?.value === "no") return;
  event.preventDefault();
  $("claude-yes").disabled = true;
  const problem = await useCode(claudeCode.value);
  $("claude-yes").disabled = false;
  $("claude-problem").textContent = problem;
  if (problem) return;
  claudeCode.value = "";
  $("ask-claude").close();
  drawClaude();
  tell("Claude writes your summaries, prompts and first versions in this browser from now on.", true);
});

show(null);
drawClaude();

// Home's "Try an example" opens the example.
if (location.hash === "#example") {
  history.replaceState(null, "", location.pathname);
  show(exampleTalk());
}
// The front page can also link straight to the voices Hemi knows, with app#voices.
if (location.hash === "#voices" && !voices.hidden) {
  history.replaceState(null, "", location.pathname);
  voices.click();
}
if (canTidy && new URLSearchParams(location.search).has("claude")) {
  history.replaceState(null, "", location.pathname);
  openFrom($("ask-claude"));
}
const listenCode = new URLSearchParams(location.search).get("listen");
if (listenCode !== null) history.replaceState(null, "", location.pathname);

hemi.connect(receive, () => {
  setState("idle");
  tell("This page lost touch with Hemi. Open Hemi again, then reload this page.");
});
if (listenCode !== null) beginFromLink(listenCode);
else if (!shown && !toured()) tour(0);
