// Lets the page hear through the browser, for the online version of Hemi.
//
// The microphone's sound goes to a worker in this same browser, which turns it into words.
// Nothing is uploaded: there is no Hemi server to upload it to.
let receive = () => {};
let worker = null;
let microphone = null;
let audio = null;
let wanted = false;
const asked = new Map();
// What Hemi was doing, kept for this tab only. A phone that runs short of memory closes and
// reloads the page without a word, and then this is still here: that is how Hemi notices.
const STAGE = "hemi-stage";
// How much this device can carry, kept in this browser: { light, small, voices }.
const EARS = "hemi-ears";
const PHONE = /iPhone|iPad|iPod|Android/.test(navigator.userAgent)
  || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);

function ears() {
  let kept = {};
  try { kept = JSON.parse(localStorage.getItem(EARS) ?? "{}"); } catch { /* start afresh */ }
  // A phone starts with the light copy of the speech model, which needs far less memory.
  return { light: PHONE, small: false, voices: true, ...kept };
}

const stage = (now) => (now ? sessionStorage.setItem(STAGE, now) : sessionStorage.removeItem(STAGE));
// Leaving the page in the ordinary way is not a restart.
addEventListener("pagehide", () => stage(null));

// Called when the page comes back after a restart. Steps down to something lighter, and says so.
function afterRestart(was) {
  const now = ears();
  let next = "Close other tabs and apps, then try again.";
  if (was.includes("voices") && now.voices) {
    now.voices = false;
    next = "Hemi will now write down the words without telling voices apart on this device, which needs less memory. Press Listen to try again.";
  } else if (!now.small) {
    now.small = true;
    next = "Hemi will now use its smallest ears on this device. They make more mistakes and need much less memory. Press Listen to try again.";
  }
  try { localStorage.setItem(EARS, JSON.stringify(now)); } catch { /* private browsing */ }
  return `This page restarted while Hemi was ${was.startsWith("listening") ? "listening" : "getting its ears ready"}, most likely because the device ran short of memory. ${next} To report this, send: "restarted at ${was}".`;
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
  receive({ type: "error", text });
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
      stage("listening");
      if (wanted && microphone) receive({ type: "state", state: "listening" });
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
    if (data.type === "error") { wanted = false; stopMicrophone(); stage(null); }
    receive(data);
  });
  worker.addEventListener("error", () => {
    worker = null;
    stage(null);
    for (const answer of asked.values()) answer({ problem: "failed" });
    asked.clear();
    fail("Hemi's ears could not start in this browser. A recent Chrome, Edge or Safari should work.");
  });
  return worker;
}

export const listening = () => wanted;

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
  },

  async start() {
    if (wanted) return;
    wanted = true;
    receive({ type: "state", state: "starting" });
    try {
      microphone = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: false, noiseSuppression: true, autoGainControl: true },
      });
    } catch (error) {
      return fail(`Hemi could not use the microphone. Allow it for this site in your browser, then press Start again. To report this, send: "microphone: ${error?.name ?? error}".`);
    }
    if (!wanted) return stopMicrophone();
    try {
      audio = new AudioContext({ sampleRate: 16000 });
      await audio.audioWorklet.addModule(new URL("capture.js", import.meta.url));
      const capture = new AudioWorkletNode(audio, "hemi-capture");
      const listener = hearing();
      capture.port.onmessage = ({ data }) => {
        if (wanted) listener.postMessage({ type: "audio", samples: data, at: Date.now() }, [data.buffer]);
      };
      audio.createMediaStreamSource(microphone).connect(capture);
      // Safari only runs sound through parts that lead to the speakers, so lead there in silence.
      const silence = audio.createGain();
      silence.gain.value = 0;
      capture.connect(silence).connect(audio.destination);
      // A phone may hold new sound back until it is told to go.
      if (audio.state !== "running") await audio.resume();
      stage("loading speech");
      listener.postMessage({ type: "load", ears: ears() });
    } catch (error) {
      console.error(error);
      fail(`This browser could not set up listening. A recent Chrome, Edge or Safari should work. To report this, send: "setup: ${String(error?.message ?? error).slice(0, 140)}".`);
    }
  },

  async stop() {
    if (!wanted) return;
    wanted = false;
    stopMicrophone();
    stage(null);
    // The worker finishes the sentence in progress, then says it is idle.
    worker?.postMessage({ type: "flush" });
  },
};
