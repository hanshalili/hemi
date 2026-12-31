// The page for Hemi's site. What it shows lives in this tab only, unless the visitor chooses to
// keep conversations in this browser (see library.js). It sends words nowhere by itself.
//
// The same page works two ways. Opened from the Hemi program on a computer, it talks to that
// program. Opened from the web, there is no program, so the browser itself does the listening.

import { chime, unlockChimes } from "./chime.js";
import { PARTNERS, nameOfChoice, readChoices, saveChoices } from "./choices.js";
import { notesAsText, workOut } from "./notes.js";
import { Library, asText, fileName, handOff, matches, nameOf, readLines, titleFrom } from "./library.js";
import { forgetCode, useCode, usesClaude } from "./claude.js";
import { notesText, projectPrompt, stepPrompt, sumUp } from "./sum.js";
import { tidied, tidy } from "./tidy.js";

const $ = (id) => document.getElementById(id);
const app = $("app");
const stream = $("stream");
const home = $("turns-home");
const preview = $("preview");
const alertBox = $("alert");
const mic = $("record"); // starts and stops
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
const choices = readChoices(localStorage);

const title = $("title");
const titleEdit = $("title-edit");
let shown = null; // the session on screen, or null on the opening screen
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

// One shape changing into another: Hemi's face and the line between the two windows share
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
  if (state === "listening" && was !== "listening") chime("listen");
  if (state !== "listening" && was === "listening") chime("off");
  const listening = state === "listening";
  // The state itself changes at once; only the drawing waits for the change of shape, and
  // it reads the state as it is by then, so two quick changes cannot land out of order.
  app.dataset.state = state;
  stayAwake();
  morph(drawScreen, hearingWanted(state) !== app.classList.contains("is-hearing"));
  $("status-text").textContent =
    { idle: "Not listening", starting: "Waking up", listening: "Listening", writing: "Writing it down" }[state];
  const does = listening ? "Stop listening" : state === "starting" ? "Hemi is getting ready" : state === "writing" ? "Hemi is writing it down" : "Start listening";
  mic.setAttribute("aria-label", does);
  mic.title = does;
  mic.setAttribute("aria-pressed", String(listening));
  drawBusy();
  mic.disabled = state === "starting" || state === "writing";
  if (state === "listening") recorded = 0;
  if (state !== "writing") progress = null;
  drawLeft();
  if (state !== "listening") showPreview("");
  if (state === "listening") tell("");
  if (state === "listening") heardVoices = [];
  if (state === "idle") { lastHeard = live ?? lastHeard; live = null; drawSide(); if (shown) drawWork(); sumIfPromised(); }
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
function tell(text, notice = false, brief = false) {
  clearTimeout(fading);
  alertBox.textContent = text;
  alertBox.hidden = !text;
  alertBox.classList.toggle("is-notice", notice);
  if (text && brief) fading = setTimeout(() => tell(""), 2500);
}

// The transcript box on the opening screen: what Hemi is doing, and the words it is in the
// middle of hearing. The first finished line opens the conversation itself.
const HEARING = { starting: "Getting ready", listening: "Listening", writing: "Writing it down" };
const HEARING_HINT = {
  starting: "Hemi is getting ready. The first time, it downloads its speech model, which can take a minute.",
  listening: "Start talking and the words appear.",
  writing: "Hemi is going back over the whole recording to write it down properly.",
};
// Where live words are off, the screen is a plain recorder until Stop.
const NO_LIVE_WORDS = "Talk for as long as you like. The words appear after you press Stop.";
let recorded = 0; // seconds recorded so far in this session
let markedUntil = 0; // for how long the screen says that a moment was marked
let progress = null; // { done, total } while a recording is written down
const length = (seconds) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
function hearingState() {
  const state = app.dataset.state;
  if (state === "listening" && Date.now() < markedUntil) return "Marked";
  if (state === "listening" && recorded) return `${HEARING.listening} · ${length(recorded)}`;
  if (state === "writing" && progress?.total > 1) return `${HEARING.writing} · ${Math.floor((100 * progress.done) / progress.total)}%`;
  return HEARING[state] ?? "";
}
const hearingWanted = (state) => state !== "idle";
const SPOKEN = "Hey, Hemi's listening. Say stop if you'd rather not.";
let spokeAt = 0;
let saying = false;
const READY = $("ready").textContent;
function drawHearing() {
  const state = app.dataset.state;
  const on = hearingWanted(state);
  app.classList.toggle("is-hearing", on);
  // The record button is there to start with and for as long as Hemi listens. With a session
  // open, going back to the list is the way to the next recording.
  $("hearing").hidden = !on && shown;
  $("hearing-state").textContent = !on ? "Record" : saying ? SPOKEN : hearingState();
  $("mark").hidden = !hemi.mark || state !== "listening";
  $("mark").classList.toggle("is-on", Date.now() < markedUntil);
  // Until there are words, the line under the face says what is going on.
  $("ready").textContent = !on ? READY : state === "listening" && hemi.liveWords?.() === false ? NO_LIVE_WORDS
    : state === "starting" && hemi.records ? "Hemi is opening the microphone. Start talking after the sound." : HEARING_HINT[state];
}
// One press says that what is being said now matters. The line it falls on gets a star once the
// words are written down, and the summary gives that line more weight.
$("mark").addEventListener("click", () => {
  if (!hemi.mark()) return;
  markedUntil = Date.now() + 1500;
  drawHearing();
  setTimeout(drawHearing, 1600);
});

function showPreview(text) {
  if (app.dataset.state !== "idle") $("hearing-state").textContent = text ? "Hearing speech" : hearingState();
  // Words Hemi is in the middle of hearing show in the transcript window, also before the
  // first finished line has opened a conversation.
  const here = text && (shown ? shown === live : app.dataset.state !== "idle");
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
function drawWork() {
  if (!shown) return;
  // Once Hemi's AI has summed the session up, that takes the place of what the rules found.
  if (canTidy && shown.notes) return drawSummary(shown);
  // Where there is an AI to sum up, what plain rules guess would only be in the way.
  if (canTidy) {
    $("work").replaceChildren(...peopleToRemember(), ...(shown === live || !shown.turns.length
      ? [element("p", "pane-hint", "The summary goes here after you press Stop.")]
      : sumOffer(shown)));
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
  work.unshift(...peopleToRemember());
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
  const pass = element("button", "button button-main", `Send to ${partner}`);
  pass.type = "button";
  pass.addEventListener("click", () => $("hand-off").click());
  $("sketch").replaceChildren(
    element("h2", "", "First version"),
    card,
    element("p", "work-note", "A sketch from what was said, not a working app. Solid rows are ideas someone backed; dashed rows are still open. Your AI builds the real one."),
    element("h2", "", "Prompt"),
    element("pre", "prompt-peek", shown.turns.length ? handOff(shown, (at) => day.format(at), (at) => clock.format(at), notesAsText(notes)).slice(0, 420) : "The prompt is written from the transcript once there are words."),
    element("p", "work-note", `Hemi writes this for the AI you use. Nothing is sent: Send to shows all of it, and you copy it to ${partner} once the people who spoke agree.`),
    pass,
  );
}

// People Hemi told apart in the session that just ended and has no name for. Remembering one
// is that person's choice, asked in the Voices dialog; nothing is kept from here.
function peopleToRemember() {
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
    return [
      element("h2", "", "People Hemi can remember"),
      element("p", "work-note", "Only with that person's yes. Hemi then knows their voice in later sessions, on this device."),
      list,
    ];
  }
  return [];
}

// The offer to sum a session up, and the summary itself. Summing up is the one thing here
// that sends words, only on the press, and the line beside the button says where they go.
let summing = null; // the session Hemi's AI is reading now
function sumButton(conversation, label) {
  const go = element("button", "button button-main", label);
  go.type = "button";
  go.id = "sum-up";
  go.disabled = summing !== null;
  if (summing === conversation) go.replaceChildren(element("b", "busy-word", busyWord()));
  go.addEventListener("click", () => sumSession(conversation));
  return go;
}
const sumNote = () => `Summary, next steps and prompts. ${usesClaude()
  ? "Sends these words through Cloudflare to Anthropic, where Claude reads them. If Claude cannot answer, Gemma on Cloudflare does."
  : "Sends these words to Cloudflare, where Gemma, an open AI model from Google, reads them."} Nothing is kept there. Press it only if the people who spoke are fine with that.`;
const NOT_CLAUDE = "Claude could not write this one, so Gemma did. The daily limit may be reached or the credit used up.";
const NOT_GROK = "Grok could not write all of this down, so Whisper wrote the rest. The daily limit may be reached or the credit used up.";
let missedGrok = false;
function sumOffer(conversation) {
  return [sumButton(conversation, "Sum up"), element("p", "work-note", sumNote())];
}

// Summing up without another press, after a recording that the cloud wrote down. The page says
// so before listening starts, so it happens only if it was on then, and only with the AI that
// was named then. Sound kept on this device is never followed by words that leave by themselves.
const sumsUp = () => canTidy && hemi.records === true && usesCloud() && choices.sumsUp;
let promised = null; // what was said when this recording began: { claude }, or null
let due = null; // the session to sum up as soon as listening is over
const FEW_WORDS = 12; // less than this is not worth a summary
function sumIfPromised() {
  const conversation = due;
  const told = promised;
  due = null;
  promised = null;
  if (!conversation || !told || !sumsUp() || told.claude !== usesClaude()) return;
  if (conversation.turns.reduce((count, turn) => count + wordsOf(turn.text).length, 0) < FEW_WORDS) return;
  sumSession(conversation);
}

async function sumSession(conversation) {
  if (summing) return;
  summing = conversation;
  // Summing up starts right after the words are down, so what was said about them stays.
  tell(missedGrok ? NOT_GROK : "", missedGrok);
  missedGrok = false;
  drawWork();
  drawBusy();
  const answer = await sumUp(conversation);
  summing = null;
  if (answer.notes) {
    conversation.notes = answer.notes;
    // The first words make a poor title. A name the person gave stays.
    if (!conversation.named && answer.notes.title) {
      conversation.title = answer.notes.title;
      if (conversation === shown) title.textContent = conversation.title;
    }
  } else if (conversation === shown) tell(answer.problem);
  changed(conversation);
  drawWork();
  drawBusy();
  if (usesClaude() && answer.by === "gemma") tell(NOT_CLAUDE, true);
  if (answer.notes && conversation === shown) $("pane-work").scrollTop = 0;
}
function drawSummary(conversation) {
  const { notes } = conversation;
  const at = (moment) => clock.format(moment);
  const work = [...peopleToRemember(), element("h2", "", "Summary"), element("p", "work-about", notes.summary)];
  if (notes.points.length) {
    const points = element("ul", "points");
    points.append(...notes.points.map((point) => element("li", "", point)));
    work.push(element("h2", "", "Key points"), points);
  }
  work.push(element("h2", "", "Next steps"));
  if (notes.steps.length) {
    const steps = element("ul", "ideas");
    steps.append(...notes.steps.map((step) => {
      const row = element("li", "idea step");
      const go = element("button", "button button-small", "Get prompt");
      go.type = "button";
      go.setAttribute("aria-label", `Get a prompt for: ${step.text}`);
      go.addEventListener("click", () => openHand(stepPrompt(step, notes, conversation, at)));
      row.append(element("span", "idea-text", step.text), ...(step.by ? [element("small", "idea-who", `From ${step.by}`)] : []), go);
      return row;
    }));
    work.push(steps);
  } else work.push(element("p", "work-none", "Nothing to do came up."));
  $("work").replaceChildren(...work);

  const rest = [];
  if (notes.project) {
    const card = element("div", "sketch-card");
    const go = element("button", "button button-main", "Start this project");
    go.type = "button";
    go.addEventListener("click", () => openHand(projectPrompt(notes, conversation, at)));
    card.append(element("b", "sketch-title", notes.project.name), element("p", "sketch-about", notes.project.goal), go);
    rest.push(element("h2", "", "Project"), card);
  }
  const again = sumButton(conversation, "Sum up again");
  again.classList.remove("button-main");
  rest.push(element("p", "work-note", "Hemi's AI wrote this and can get things wrong. The transcript is the record. Summing up again sends the words again; nothing is kept there."), again);
  $("sketch").replaceChildren(...rest);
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

// Opens a session, or with null goes back to the opening screen.
function show(conversation) {
  if (conversation !== shown) leave();
  const moves = !conversation !== !shown;
  shown = conversation;
  title.textContent = shown?.title ?? "";
  title.hidden = false;
  titleEdit.hidden = true;
  drawWork();
  drawSave();
  drawSide();
  // Hemi's face turns into the line between the two windows, and back.
  morph(drawScreen, moves);
  showPreview("");
}

// Draws what is on screen from what is open and whether Hemi is listening: the opening screen
// with its list, Hemi listening, or one session as two windows with a line between them.
function drawScreen() {
  const hearing = hearingWanted(app.dataset.state);
  const open = Boolean(shown);
  const list = open ? listFor(shown) : null;
  if (home.firstChild !== list) {
    home.replaceChildren(...(list ? [list] : []));
    // A session is read from its start. While Hemi listens the newest line matters.
    stream.scrollTop = shown && shown === live && app.dataset.state === "listening" ? stream.scrollHeight : 0;
    $("pane-work").scrollTop = 0;
    pinned = true;
  }
  stream.classList.toggle("has-turns", open);
  app.classList.toggle("is-home", !open && !hearing);
  app.classList.toggle("is-split", open);
  $("divide").hidden = !open;
  $("pane-work").hidden = !open;
  document.querySelector(".bar").hidden = !open;
  $("back").hidden = hearing;
  $("sessions").hidden = open || hearing;
  // Typing a conversation to build from is for the program on a computer only.
  $("composer").hidden = !canBuild || hearing;
  drawHearing();
}
$("back").addEventListener("click", () => {
  tell("");
  show(null);
});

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
    button.append(title, element("small", "", canKeep && !conversation.kept ? `Not saved · ${when}` : when));
    button.addEventListener("click", () => show(conversation));
    const item = element("li");
    item.append(button);
    return item;
  }));
  $("search").hidden = all.length < 4 && !query;
  $("sessions-title").hidden = !all.length;
  $("no-match").hidden = found.length > 0 || !all.length;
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
  item.classList.toggle("is-starred", turn.starred === true);
  item.querySelector(".turn-star").setAttribute("aria-pressed", String(turn.starred === true));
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
  const star = tool("Mark this line", "M12 4l2.4 5.1 5.6.7-4.1 3.8 1.1 5.5L12 16.4 7 19.1l1.1-5.5L4 9.8l5.6-.7z", () => {
    if (turn.starred) delete turn.starred;
    else turn.starred = true;
    nameTurn(item, turn);
    changed(conversation);
  });
  star.classList.add("turn-star");
  tools.append(
    tool("Fix this line", "M4 20h4L19 9l-4-4L4 16zM13 7l4 4", () => fixLine(conversation, turn, item)),
    tool("Delete this line", "M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13", () => deleteLine(conversation, turn, item)),
    star,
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

function stopIfAsked(text) {
  if (!SAID_STOP.test(text.trim()) || app.dataset.state !== "listening") return false;
  // Someone would rather not. The words still wait for the owner, who can press Sum up.
  promised = null;
  hemi.stop().catch(() => tell(noAnswer));
  tell("Someone said stop, so Hemi stopped listening.", true);
  return true;
}

function hear(message) {
  // Stop is looked for first: it must work even in the seconds after Hemi spoke.
  if (!stopIfAsked(message.text) && ownVoice(message.text)) {
    return;
  }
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
  // Which line each piece of the recording became, for the stars: [{ start, turn }].
  const places = [];
  for (const line of message.turns) {
    if (Date.parse(line.at) < forgottenUntil) continue;
    const text = line.start < 12 ? withoutOwnVoice(line.text) : line.text;
    if (!text) continue;
    const from = line.from.map((id) => before.get(id)).filter(Boolean);
    const touched = from.some((turn) => turn.fixed) || line.from.some((id) => heardLive.has(id) && !before.has(id));
    // A line the person fixed or deleted: their version of that moment stays as it is.
    if (touched) {
      lines.push(...from);
      places.push({ start: line.start, turn: from.at(-1) });
      continue;
    }
    const renamed = from.find((turn) => turn.renamed);
    lines.push({
      id: crypto.randomUUID(), at: line.at, speaker: renamed?.speaker ?? from.find((turn) => turn.speaker)?.speaker ?? line.speaker,
      text, note: false, utterance: line.from[0], ...(renamed ? { renamed: true } : {}),
      ...(from.some((turn) => turn.starred) ? { starred: true } : {}),
    });
    places.push({ start: line.start, turn: lines.at(-1) });
  }
  // People press just after they hear the thing that matters, so a star goes to the line that
  // was being said a moment before. A line the person deleted takes its star with it.
  for (const seconds of message.stars ?? []) {
    const place = places.findLast(({ start }) => start <= seconds - 1) ?? places[0];
    if (place?.turn) place.turn.starred = true;
  }
  if (!lines.length) {
    if (!conversation?.turns.length) tell("Hemi did not hear anyone speak in that recording.", true);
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

// Hemi's own opening words are on the recording too. Takes them off the front of a line.
function withoutOwnVoice(text) {
  const words = text.split(/\s+/);
  const own = new Set([...wordsOf(SPOKEN), "hemi", "is", "you", "would"]);
  let best = 0;
  let mine = 0;
  words.slice(0, 13).forEach((word, i) => {
    if (!wordsOf(word).some((one) => own.has(one))) return;
    mine += 1;
    if (mine >= 5 && mine >= (i + 1) * 0.75) best = i + 1;
  });
  return words.slice(best).join(" ");
}

// The sound of the session that just ended, to play on this page. It is only in memory.
let playing = "";
function offerPlayback(file) {
  if (playing) URL.revokeObjectURL(playing);
  playing = file ? URL.createObjectURL(file) : "";
  if (playing) $("playback-sound").src = playing;
  else $("playback-sound").removeAttribute("src");
  $("playback").hidden = !playing;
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
      turn.fixed = true;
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

const written = () =>
  asText(shown, (at) => day.format(at), (at) => clock.format(at), shown.notes ? notesText(shown.notes) : "");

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
  if (!shown.turns.length) return tell("There is nothing in this session to send yet.", true, true);
  const { notes } = shown;
  openHand(handOff(shown, (at) => day.format(at), (at) => clock.format(at), notes ? notesText(notes) : notesAsText(workOut(shown.turns)), Boolean(notes)), canTidy);
});
// Which AI the prompt goes to. A direct connection to one of them would go here too.
function drawPartners() {
  $("hand-partners").replaceChildren(...PARTNERS.map((one) => {
    const pick = element("button", "chip", one.name);
    pick.type = "button";
    pick.title = one.about;
    pick.setAttribute("aria-pressed", String(one.id === choices.partner));
    pick.addEventListener("click", () => {
      choices.partner = one.id;
      saveChoices(localStorage, choices);
      drawPartners();
      if (shown) drawWork();
    });
    return pick;
  }));
  const partner = PARTNERS.find((one) => one.id === choices.partner);
  $("hand-open").href = partner.href;
  $("hand-open").textContent = `Copy and open ${partner.name}`;
}
drawPartners();
// Shows a prompt to read, change and take to an AI. One already written from the summary
// needs no tidying.
function openHand(prompt, tidyToo = false) {
  $("hand-text").value = prompt;
  handAgreed.checked = false;
  $("hand-done").hidden = true;
  $("hand-tidy-row").hidden = !tidyToo;
  drawHandOff();
  hand.showModal();
  $("hand-text").scrollTop = 0;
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
  offerPlayback(null);
  lists.delete(conversation.id);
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

// Keeping conversations on this device

const keep = $("keep");
// Hans chose words from the cloud as the usual way: nothing to download, far fewer mistakes. A
// line under the record button says that sound goes to Cloudflare. A switch in Settings keeps
// it here instead, so every line that says where things stay must follow it.
const deviceSwitch = $("on-device");
const usesCloud = () => canCloud && hemi.cloud();
// Online, the sound is on this device until its words are written down.
const UNTIL_WRITTEN = hemi.records ? "Hemi deletes its recording from this device once the words are written down, and you can play it here until you close the page. One it could not write down is deleted when you open Hemi a day later. " : "";
const toHemisAI = () => `${sumsUp() ? " To be summed up, or when you press Tidy," : " When you press Sum up or Tidy,"} the words go ${usesClaude()
  ? "through Cloudflare to Claude at Anthropic, and neither keeps them."
  : "to Hemi's AI on Cloudflare, which keeps nothing."}`;
// What happens to the sound, for the lines people read before listening starts.
const afterStop = () => (usesClaude()
  ? `passes it to Grok at xAI to be written down${sumsUp() ? ", and the words to Claude at Anthropic to be summed up. None of them stores" : ". Neither stores"} anything`
  : !sumsUp() ? "writes the words down and stores nothing"
    : "writes the words down, sums them up and stores nothing");
function drawKeeping() {
  keep.setAttribute("aria-checked", String(library.keeping));
  deviceSwitch.setAttribute("aria-checked", String(!usesCloud()));
  $("cloud-line").hidden = !usesCloud();
  $("cloud-line").textContent = usesClaude()
    ? `Sound goes through Cloudflare to Grok at xAI to be written down${sumsUp() ? ", then the words go to Claude at Anthropic to be summed up. None of them stores" : ". Neither stores"} it.`
    : !sumsUp() ? "Sound goes to Cloudflare to be written down, and isn't stored there."
      : "Sound goes to Cloudflare to be written down and summed up, and isn't stored there.";
  $("sums-row").hidden = !canTidy || !usesCloud();
  $("sums-up").setAttribute("aria-checked", String(choices.sumsUp));
  // The larger speech model only matters where this device writes the words.
  if (hemi.canBetterEars) $("ears-row").hidden = usesCloud();
  $("first-listen-text").textContent = `Hemi starts with a sound and says out loud that it is listening. It records on this device${
    usesCloud() ? `. The sound goes to Cloudflare, which ${afterStop()}` : ", writes the words down when you press Stop"
  }, and then the recording is deleted. Let the people with you know that, and stop if anyone would rather not. Anyone can also say "stop".`;
  if (usesCloud()) {
    $("side-foot").textContent = `When you press Stop, the recording goes ${usesClaude()
      ? "through Cloudflare to xAI, where Grok turns it into words. If Grok cannot, Whisper on Cloudflare does. Nothing is kept there."
      : "to Cloudflare, which turns it into words with Whisper and keeps nothing."} ${UNTIL_WRITTEN}${
      library.keeping
        ? "The words of new sessions are kept in this browser, on this device only, until you delete them."
        : "The words are not kept, so closing this page forgets them."}`;
    if (hemi.liveWords?.() === false) $("side-foot").textContent += " The shortest phrases go there while you talk, so that Hemi can hear someone say stop.";
    if (canTidy) $("side-foot").textContent += toHemisAI();
    if (!library.keeping && library.kept.length) $("side-foot").textContent += " Sessions you saved stay on this device until you delete them.";
    if (!$("voices").hidden) $("side-foot").textContent += " A voice added under Voices stays on this device until you delete it.";
    $("agree-text").textContent = `Hemi will record everyone in the room and keep the words on this device. The sound goes to Cloudflare, which ${afterStop()}. Start only if each person knows all of that and said yes.`;
    return;
  }
  $("side-foot").textContent = !canKeep
    ? "Sound and words stay on this device. Hemi saves nothing it hears, so closing this page forgets it."
    : library.keeping
      ? `Sound is never sent. ${UNTIL_WRITTEN || "It is not saved either. "}The words of new sessions are kept in this browser, on this device only, until you delete them.`
      : `Sound and words stay on this device. ${UNTIL_WRITTEN}The words are not kept, so closing this page forgets them.`;
  if (canTidy) $("side-foot").textContent += toHemisAI();
  // A session saved by hand stays too.
  if (canKeep && !library.keeping && library.kept.length) $("side-foot").textContent += " Sessions you saved stay on this device until you delete them.";
  // A voice someone added is kept until it is deleted, so the note must not say nothing is.
  if (canKeep && !$("voices").hidden) $("side-foot").textContent += " A voice added under Voices stays on this device until you delete it.";
  $("agree-text").textContent = library.keeping
    ? "Hemi will record everyone in the room and keep the words on this device. Start only if each person knows both and said yes."
    : "Hemi will hear everyone in the room. Start only if each person knows it is listening and said yes.";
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
      ? `Sound goes ${usesClaude() ? "through Cloudflare to Grok at xAI" : "to Cloudflare"} to be written down from now on, and isn't stored there. Tell the people with you.`
      : "The free cloud allowance is used up for today. Hemi uses the cloud again tomorrow.", true);
  }
  drawKeeping();
});
// The cloud stopped answering or its free day ran out, and Hemi went back to this device.
addEventListener("hemi-cloud", drawKeeping);

$("sums-up").addEventListener("click", () => {
  if (app.dataset.state !== "idle") return tell("Stop listening first, then change this.");
  choices.sumsUp = !choices.sumsUp;
  saveChoices(localStorage, choices);
  drawKeeping();
});

keep.addEventListener("click", async () => {
  // The people being recorded now were told one thing about it. It holds until Stop.
  if (hemi.records && app.dataset.state !== "idle") return tell("Stop listening first, then change this.");
  if (!library.keeping) {
    const yes = await confirm(
      "Keep sessions on this device?",
      "From now on, the words of each new session are saved in this browser so you can open them later. They are not sent anywhere, and the recording is deleted once its words are written down. Tell people before you start that Hemi keeps what is said.",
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
    case "recorded":
      recorded = message.seconds;
      // The ring round the button swells with the sound, so people see that they are heard.
      mic.style.setProperty("--level", Math.min(1, Math.sqrt((message.level ?? 0) * 3)).toFixed(2));
      drawHearing();
      break;
    case "playable": offerPlayback(message.file); break;
    case "progress": progress = message; drawHearing(); break;
    case "rewritten":
      rewrite(message);
      missedGrok = message.missedGrok === true;
      if (missedGrok) tell(NOT_GROK, true);
      break;
    case "unfinished":
      left = message;
      promised = null;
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

// Listening starts on one press. Hemi does not put a question on the screen each time: it
// makes its sound and says out loud that it is listening, so everyone nearby hears it and can
// say no. Words being kept still asks first, because more than hearing happens. The very first
// time, the owner is reminded once to tell people, and told where the sound goes.
const firstListen = $("first-listen");
function begin(pressed = true) {
  if (library.keeping) return agree.showModal();
  // Without a press the browser will not open the microphone or speak, so a link asks for one.
  if (!choices.told || !pressed) return firstListen.showModal();
  startNow();
}
async function startNow() {
  offerPlayback(null);
  // A line that came in after Stop belongs to the last recording, never to this one.
  live = null;
  liveKey = null;
  setState("starting");
  promised = sumsUp() ? { claude: usesClaude() } : null;
  markedUntil = 0;
  unlockChimes();
  await announce();
  hemi.start().catch(() => {
    setState("idle");
    tell(noAnswer);
  });
}
agree.addEventListener("close", () => {
  if (agree.returnValue !== "yes") return;
  agree.returnValue = "";
  startNow();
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
// On an iPhone or iPad a page that speaks while its microphone is open can silence the
// microphone for good (https://bugs.webkit.org/show_bug.cgi?id=218815). There Hemi says a
// shorter line first and opens the microphone when it has finished.
const SPEAKS_FIRST = /iPhone|iPad|iPod/.test(navigator.userAgent)
  || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
const SPOKEN_FIRST = "Hemi's listening.";
async function announce() {
  spokeAt = Date.now();
  // The same words are written under the record button while they are said.
  saying = true;
  setTimeout(() => { saying = false; drawHearing(); }, 6000);
  try {
    const voice = speechSynthesis.getVoices().find((one) => one.localService && one.lang.startsWith("en"));
    if (!voice) return;
    const line = new SpeechSynthesisUtterance(SPEAKS_FIRST ? SPOKEN_FIRST : SPOKEN);
    line.voice = voice;
    line.lang = voice.lang;
    line.volume = 0.9;
    const finished = new Promise((resolve) => { line.onend = line.onerror = resolve; });
    speechSynthesis.cancel();
    speechSynthesis.speak(line);
    if (!SPEAKS_FIRST) return;
    // A phone that never says it has finished must not keep the microphone shut.
    await Promise.race([finished, new Promise((resolve) => setTimeout(resolve, 3000))]);
    speechSynthesis.cancel();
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

// Typing, where the Hemi program runs on this computer: a conversation to build from.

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
  send.disabled = buildState !== "idle" || !ask.value.trim();
}

if (!canBuild) {
  document.body.classList.add("is-online");
}
$("keep-row").hidden = !canKeep;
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
  if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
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
  agreeBuild.showModal();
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

// The voices Hemi knows, online only. Everything behind this entry is in voices.js, which is
// loaded when it is first pressed.
const voices = $("voices");
voices.hidden = !(online && !window.hemiDemo) && !window.hemiDemo?.voices;
async function openVoices(speaker) {
  setSide(false);
  try {
    const open = window.hemiDemo?.voices ?? (await import("./voices.js")).open;
    await open(speaker);
  } catch (error) {
    console.error(error);
    tell("Hemi could not open Voices. Reload the page and try again.");
  }
}
voices.addEventListener("click", () => openVoices());

// The face in the top bar opens and closes the settings, which slide in from the side.
function setSide(open) {
  app.dataset.side = open ? "open" : "closed";
  $("open-side").setAttribute("aria-expanded", String(open));
}
setSide(false);
$("open-side").addEventListener("click", () => setSide(app.dataset.side !== "open"));
$("scrim").addEventListener("click", () => setSide(false));

// Paid AI for the owner: Grok for the words, Claude for the rest. Only app?claude shows this, or a browser that already holds the code.
const claudeSwitch = $("claude");
const claudeCode = $("claude-code");
const tidyNote = $("hand-tidy-note").textContent;
function drawClaude() {
  $("claude-row").hidden = !canTidy || !usesClaude();
  claudeSwitch.setAttribute("aria-checked", String(usesClaude()));
  $("hand-tidy-note").textContent = usesClaude()
    ? "Sends these words through Cloudflare to Anthropic, where Claude rewrites them as a clear prompt. If Claude cannot answer, Gemma on Cloudflare does. Nothing is kept there."
    : tidyNote;
  drawKeeping();
  drawWork();
}
claudeSwitch.addEventListener("click", () => {
  forgetCode();
  drawClaude();
  tell("Paid AI is off. Whisper and Gemma do the work again. To turn it on, open the app with ?claude at the end of its address.", true);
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
  tell("From your next recording on, Grok writes down your words and Claude your summaries and prompts, in this browser.", true);
});

show(null);
drawClaude();

// A link that ends in ?listen opens ready to listen, so a shortcut can lead straight here,
// such as one on an iPhone's Action button. It asks for one press first, which is also what
// lets the browser open the microphone and speak.
// The front page can also link straight to the voices Hemi knows, with app#voices.
if (location.hash === "#voices" && !voices.hidden) {
  history.replaceState(null, "", location.pathname);
  voices.click();
}
if (canTidy && new URLSearchParams(location.search).has("claude")) {
  history.replaceState(null, "", location.pathname);
  $("ask-claude").showModal();
}
if (new URLSearchParams(location.search).has("listen")) {
  history.replaceState(null, "", location.pathname);
  begin(false);
}

hemi.connect(receive, () => {
  setState("idle");
  tell("This page lost touch with Hemi. Open Hemi again, then reload this page.");
});
