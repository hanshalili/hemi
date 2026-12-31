// Lets the page hear through the browser, for the online version of Hemi.
//
// The microphone's sound is recorded on this device (recording.js) and also goes to a worker in
// this same browser, which shows live words where it can. After Stop the worker writes the whole
// recording down, and the recording is deleted once the page has the words.
// The words come from the cloud: after Stop the worker sends the recording to Hemi's server,
// which keeps nothing. The page says so beside the microphone. With "Keep sound on this device"
// (`setCloud(false)`) nothing is uploaded, and a speech model is downloaded instead.
import { ownerHeaders, usesClaude } from "./claude.js";
import { Recording, forget, playable, unfinished } from "./recording.js";

let receive = () => {};
let worker = null;
let microphone = null;
let audio = null;
let wanted = false;
let recording = null; // the one being made or written down
let frame = 0; // how many pieces of 32 ms the microphone has given to this recording
const asked = new Map();
// What Hemi was doing, kept for this tab only. A phone that runs short of memory closes and
// reloads the page without a word, and then this is still here: that is how Hemi notices.
const STAGE = "hemi-stage";
// How much this device can carry, and whether its owner wants sound to stay on it, kept in this
// browser: { light, small, voices, better, onDevice }.
const EARS = "hemi-ears";
// The choice for the cloud, also held here in case the browser keeps nothing.
let cloudChosen = null;
// True once the cloud stopped answering, or its free day ran out, until the page is loaded again.
let cloudStopped = false;
const PHONE = /iPhone|iPad|iPod|Android/.test(navigator.userAgent)
  || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);

function ears() {
  let kept = {};
  try { kept = JSON.parse(localStorage.getItem(EARS) ?? "{}"); } catch { /* start afresh */ }
  // A phone starts with the light copy of the speech model, which needs far less memory.
  return {
    light: PHONE, small: false, voices: true, ...kept,
    cloud: cloud(kept),
    better: !PHONE && (betterChosen ?? kept.better === true),
    // Live words need a speech model on this device. With the cloud there are none, so nothing
    // large has to be downloaded and Hemi is a plain recorder until Stop.
    live: !cloud(kept),
    // There it only looks at the shortest stretches, in case someone said "stop".
    asides: cloud(kept),
  };
}

// "Better ears": a much larger speech model that makes about a third of the mistakes. It is a
// 660 MB download and needs a computer, so it is only ever on when the person chose it.
let betterChosen = new URLSearchParams(location.search).get("ears") === "better" ? true : null;
export const canBetterEars = !PHONE;
export const betterEars = () => ears().better;
// Takes effect the next time the page is loaded, because the ears are fetched once per page.
export function setBetterEars(on) {
  betterChosen = Boolean(on) && !PHONE;
  try { localStorage.setItem(EARS, JSON.stringify({ ...ears(), better: betterChosen })); } catch { /* private browsing */ }
}

// Whether sound is going to the cloud for its words when Hemi listens now. Other parts of the
// page ask this, so that one question to the group covers everything that leaves the device.
export function cloud(kept) {
  if (!kept) try { kept = JSON.parse(localStorage.getItem(EARS) ?? "{}"); } catch { kept = {}; }
  // Whoever fetched the better ears chose this device for its words.
  return (cloudChosen ?? !(kept.onDevice ?? kept.better === true)) && !cloudStopped;
}

// Turns words from the cloud on or off.
export function setCloud(on) {
  cloudChosen = Boolean(on);
  try { localStorage.setItem(EARS, JSON.stringify({ ...ears(), onDevice: !cloudChosen })); } catch { /* private browsing */ }
}

const stage = (now) => (now ? sessionStorage.setItem(STAGE, now) : sessionStorage.removeItem(STAGE));
// Leaving the page in the ordinary way is not a restart.
addEventListener("pagehide", () => stage(null));

// Called when the page comes back after a restart. Steps down to something lighter, and says so.
function afterRestart(was) {
  const now = ears();
  let next = "Close other tabs and apps, then try again.";
  if (now.better) {
    now.better = false;
    betterChosen = false;
    next = "Hemi has switched its better ears off on this device, because they need the most memory. Press Listen to try again.";
  } else if (was.includes("voices") && now.voices) {
    now.voices = false;
    next = "Hemi will now write down the words without telling voices apart on this device, which needs less memory. Press Listen to try again.";
  } else if (!now.small && !cloud()) {
    now.small = true;
    next = "Hemi will now use its smallest ears on this device. They make more mistakes and need much less memory. Press Listen to try again.";
  }
  try { localStorage.setItem(EARS, JSON.stringify(now)); } catch { /* private browsing */ }
  // What was recorded is still here, and the page offers it by itself.
  return `This page restarted while Hemi was ${was.startsWith("listening") ? "listening" : was.startsWith("writing") ? "writing" : "getting its ears ready"}, most likely because the device ran short of memory. ${next} To report this, send: "restarted at ${was}".`;
}

function stopMicrophone() {
  microphone?.getTracks().forEach((track) => track.stop());
  microphone = null;
  audio?.close();
  audio = null;
}

function fail(text) {
  wanted = false;
  stopMicrophone();
  if (recording) drop(recording);
  receive({ type: "error", text });
  receive({ type: "state", state: "idle" });
}

// What was recorded can be played on this page until the next recording starts or the page is
// closed, so that a person can tell a microphone that heard badly from words written badly.
async function offerToPlay(one) {
  const sound = await playable(one.id, one.spare).catch(() => null);
  if (sound && !wanted) receive({ type: "playable", ...sound });
}

// Safari can silence an open microphone and never give it back, for one when the page speaks
// (https://bugs.webkit.org/show_bug.cgi?id=218815). Opening it again brings the sound back.
let listenTo = null; // connects a microphone to the recording in progress
const openMicrophone = () => navigator.mediaDevices.getUserMedia({
  audio: { channelCount: 1, echoCancellation: false, noiseSuppression: true, autoGainControl: true },
});
function watch(stream) {
  const [track] = stream.getAudioTracks();
  if (!track) return;
  // A phone call, or a microphone that is unplugged, ends the recording. Write down what there is.
  track.addEventListener("ended", () => { if (stream === microphone) transport.stop(); });
  const silenced = () => setTimeout(async () => {
    if (!wanted || stream !== microphone || !track.muted || document.visibilityState !== "visible") return;
    try {
      const again = await openMicrophone();
      if (!wanted || stream !== microphone) return again.getTracks().forEach((one) => one.stop());
      microphone = again;
      track.stop();
      watch(again);
      listenTo?.(again);
    } catch (error) {
      receive({ type: "notice", text: `The microphone went silent and Hemi could not open it again. Press Stop and start again. To report this, send: "silent: ${error?.name ?? error}".` });
    }
  }, 700);
  track.addEventListener("mute", silenced);
  if (track.muted) silenced();
}

// Says once in a recording that the microphone gives next to nothing.
const FAINT = 0.002;
const FAINT_SECONDS = 8;

function drop(one) {
  forget(one.id).catch(() => {});
  one.release?.();
  if (one === recording) recording = null;
}

// Asks the worker to write a finished recording down.
function writeDown(one, marks) {
  receive({ type: "state", state: "writing" });
  stage("writing it down");
  // Its sound goes to the cloud only if the people in it were told so when it was made.
  hearing().postMessage({
    type: "rewrite", id: one.id, startedAt: one.talk.startedAt, spare: one.spare, marks,
    cloud: one.talk.cloud && cloud(), owner: one.talk.paid ? ownerHeaders() : {},
  });
}

// Listening is over. The worker finishes the sentence in progress and says who spoke when, and
// then the whole recording is written down. Live words are no longer wanted, so only what the
// writing needs is loaded, if it was not already.
function finish() {
  const listener = hearing();
  listener.postMessage({ type: "load", ears: { ...ears(), live: false, asides: false } });
  listener.postMessage({ type: "flush" });
}

// The words did not come, but the recording is still here.
function unwritten(text) {
  stage(null);
  const one = recording;
  if (one) offerToPlay(one);
  if (one) receive({ type: "unfinished", id: one.id, startedAt: one.talk.startedAt, seconds: one.seconds, text });
  receive({ type: "state", state: "idle" });
}

function hearing() {
  if (worker) return worker;
  worker = new Worker(new URL("speech-worker.js", import.meta.url), { type: "module" });
  worker.addEventListener("message", ({ data }) => {
    if (data.type === "stage") {
      if (sessionStorage.getItem(STAGE)) stage(data.stage === "voices" ? "loading voices" : "listening with voices");
      return;
    }
    if (data.type === "ready") {
      if (wanted) stage("listening");
      receive({ type: "notice", text: "" });
      return;
    }
    if (data.type === "not-ready") {
      if (wanted) {
        receive({ type: "notice", text: `Hemi could not get its live words ready, but it is still recording. It tries again after you press Stop.${data.why}` });
      } else if (recording) {
        unwritten(`Hemi could not get its ears ready. Check the internet and try again.${data.why}`);
      }
      return;
    }
    if (data.type === "flushed") {
      if (recording && !wanted) writeDown(recording, data.marks);
      return;
    }
    if (data.type === "unwritten") {
      unwritten(data.cloud ? "Hemi could not reach the cloud to write this down." : `Hemi could not write this down.${data.why}`);
      return;
    }
    if (data.type === "rewritten") {
      stage(null);
      const one = recording;
      receive({ ...data, stars: one?.id === data.recording ? one.talk.marks ?? [] : [] });
      receive({ type: "state", state: "idle" });
      // The page has the words now, so the stored sound goes.
      if (one?.id === data.recording) offerToPlay(one).finally(() => drop(one));
      return;
    }
    if (data.type === "cloud") {
      // The worker went back to the ears on this device. Its notice says why.
      cloudStopped = !data.on;
      dispatchEvent(new CustomEvent("hemi-cloud", { detail: { on: cloud() } }));
      return;
    }
    if (data.type === "voices-heard") {
      heardVoices = data.voices;
      dispatchEvent(new CustomEvent("hemi-voices-heard", { detail: heardVoices }));
      return;
    }
    if (data.type === "voiceprint") {
      asked.get(data.ask)?.(data);
      asked.delete(data.ask);
      return;
    }
    receive(data);
  });
  worker.addEventListener("error", () => {
    worker = null;
    stage(null);
    for (const answer of asked.values()) answer({ problem: "failed" });
    asked.clear();
    const text = "Hemi's ears could not start in this browser. A recent Chrome, Edge or Safari should work.";
    if (wanted) receive({ type: "notice", text: `${text} It is still recording.` });
    else if (recording) unwritten(text);
    else fail(text);
  });
  return worker;
}

export const listening = () => wanted;
// A phone pauses the sound while its screen is locked. Go on when the person comes back.
document.addEventListener("visibilitychange", () => {
  if (!wanted || document.visibilityState !== "visible") return;
  audio?.resume().catch(() => {});
  if (microphone?.getAudioTracks()[0]?.muted) watch(microphone);
});

// Turns a person's voice sample into a voice description, for voices.js. The sample goes to
// the worker in this browser and is not kept. Answers { vector, model } or { problem }.
export function voiceprint(samples) {
  return new Promise((resolve) => {
    const ask = crypto.randomUUID();
    asked.set(ask, resolve);
    hearing().postMessage({ type: "voiceprint", ask, samples }, [samples.buffer]);
  });
}

// The voices of the conversation that just ended that Hemi could tell apart and has no name
// for: [{ speaker: "Person 2", seconds }]. Also sent as a "hemi-voices-heard" event on window.
let heardVoices = [];
export const heard = () => heardVoices;

// Asks for the description of one of those voices, to keep once that person has said yes.
// Answers { vector, model } or { problem }.
export function remember(speaker) {
  return new Promise((resolve) => {
    const ask = crypto.randomUUID();
    asked.set(ask, (answer) => {
      if (answer.vector) {
        heardVoices = heardVoices.filter((voice) => voice.speaker !== speaker);
        dispatchEvent(new CustomEvent("hemi-voices-heard", { detail: heardVoices }));
      }
      resolve(answer);
    });
    hearing().postMessage({ type: "remember", ask, speaker });
  });
}

export const transport = {
  canBuild: false,
  // Words can be kept in this browser, when the visitor chooses that.
  canKeep: true,
  // Words come from Whisper in the cloud, unless the visitor keeps sound on this device.
  canCloud: true,
  // The sound is on this device until its words are written down. The page says so.
  records: true,
  liveWords: () => ears().live,
  canBetterEars,
  // About how many MB the speech model of this device is, the first time.
  download: PHONE ? 70 : 160,
  cloud,
  setCloud,

  connect(onMessage) {
    receive = onMessage;
    receive({ type: "state", state: "idle" });
    // A phone closes and reloads a page that uses too much memory, without a word. If the page
    // was getting its ears ready when that happened, say so.
    const was = sessionStorage.getItem(STAGE);
    if (was) {
      stage(null);
      receive({ type: "error", text: afterRestart(was) });
    }
    unfinished().then(([one]) => { if (one && !recording) receive({ type: "unfinished", ...one }); }).catch(() => {});
  },

  // Writes down a recording that was left behind, by a restart or a lost connection.
  async rewrite(id) {
    if (wanted) return;
    if (recording?.id !== id) {
      const one = (await unfinished()).find((other) => other.id === id);
      if (!one) return receive({ type: "error", text: "That recording is gone. Hemi keeps one for a day at most." });
      recording = { id, talk: one, spare: new Map(), seconds: one.seconds };
    }
    receive({ type: "state", state: "writing" });
    finish();
  },

  // Marks this moment of the recording. Answers how many there are now, or 0 if none is running.
  mark: () => (wanted && recording ? recording.mark() : 0),

  async discard(id) {
    if (recording?.id === id) drop(recording);
    else await forget(id);
  },

  async start() {
    if (wanted) return;
    // One that could not be written down stays on the device and is offered again later.
    recording?.release?.();
    recording = null;
    wanted = true;
    receive({ type: "state", state: "starting" });
    try {
      microphone = await openMicrophone();
    } catch (error) {
      return fail(`Hemi could not use the microphone. Allow it for this site in your browser, then press Start again. To report this, send: "microphone: ${error?.name ?? error}".`);
    }
    if (!wanted) return stopMicrophone();
    try {
      audio = new AudioContext({ sampleRate: 16000 });
      await audio.audioWorklet.addModule(new URL("capture.js", import.meta.url));
      const capture = new AudioWorkletNode(audio, "hemi-capture");
      const listener = hearing();
      recording = new Recording(cloud(), usesClaude());
      const one = recording;
      frame = 0;
      let loudest = 0; // in the last second
      let ever = 0;
      let told = false;
      capture.port.onmessage = ({ data }) => {
        if (!wanted || one !== recording) return;
        one.add(data);
        for (const sample of data) loudest = Math.max(loudest, Math.abs(sample));
        // Once a second, so the page can show how long it has been.
        if (frame % 31 === 0) {
          receive({ type: "recorded", seconds: one.seconds, level: loudest });
          ever = Math.max(ever, loudest);
          loudest = 0;
          if (!told && ever < FAINT && one.seconds > FAINT_SECONDS) {
            told = true;
            receive({ type: "notice", text: "Hemi hears almost nothing from the microphone. Check that nothing covers it, that no other app is using it, and that the right one is chosen." });
          }
        }
        listener.postMessage({ type: "audio", samples: data, at: Date.now(), frame }, [data.buffer]);
        frame += 1;
      };
      let source = null;
      listenTo = (stream) => {
        source?.disconnect();
        source = audio.createMediaStreamSource(stream);
        source.connect(capture);
      };
      listenTo(microphone);
      watch(microphone);
      // Safari only runs sound through parts that lead to the speakers, so lead there in silence.
      const silence = audio.createGain();
      silence.gain.value = 0;
      capture.connect(silence).connect(audio.destination);
      // A phone may hold new sound back until it is told to go.
      if (audio.state !== "running") await audio.resume();
      // Recording has begun. Live words follow when the speech model is ready.
      receive({ type: "state", state: "listening" });
      stage(cloud() ? "listening" : "loading speech");
      listener.postMessage({ type: "load", ears: ears(), owner: ownerHeaders() });
    } catch (error) {
      console.error(error);
      fail(`This browser could not set up listening. A recent Chrome, Edge or Safari should work. To report this, send: "setup: ${String(error?.message ?? error).slice(0, 140)}".`);
    }
  },

  async stop() {
    if (!wanted) return;
    wanted = false;
    stopMicrophone();
    receive({ type: "state", state: "writing" });
    await recording?.finish();
    finish();
  },
};
