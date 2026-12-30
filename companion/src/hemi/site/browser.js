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
const GETTING_READY = "hemi-getting-ready";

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

function ears() {
  if (worker) return worker;
  worker = new Worker(new URL("speech-worker.js", import.meta.url), { type: "module" });
  worker.addEventListener("message", ({ data }) => {
    if (data.type === "ready") {
      sessionStorage.removeItem(GETTING_READY);
      if (wanted && microphone) receive({ type: "state", state: "listening" });
      return;
    }
    if (data.type === "voiceprint") {
      asked.get(data.ask)?.(data);
      asked.delete(data.ask);
      return;
    }
    if (data.type === "error") { wanted = false; stopMicrophone(); sessionStorage.removeItem(GETTING_READY); }
    receive(data);
  });
  worker.addEventListener("error", () => {
    worker = null;
    sessionStorage.removeItem(GETTING_READY);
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
    ears().postMessage({ type: "voiceprint", ask, samples }, [samples.buffer]);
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
    if (sessionStorage.getItem(GETTING_READY)) {
      sessionStorage.removeItem(GETTING_READY);
      receive({ type: "error", text: "This page restarted while Hemi was getting its ears ready, most likely because the phone ran short of memory. Close other tabs and apps, then try again. To report this, send: \"page restarted while getting ready\"." });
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
      const hearing = ears();
      capture.port.onmessage = ({ data }) => {
        if (wanted) hearing.postMessage({ type: "audio", samples: data, at: Date.now() }, [data.buffer]);
      };
      audio.createMediaStreamSource(microphone).connect(capture);
      // Safari only runs sound through parts that lead to the speakers, so lead there in silence.
      const silence = audio.createGain();
      silence.gain.value = 0;
      capture.connect(silence).connect(audio.destination);
      // A phone may hold new sound back until it is told to go.
      if (audio.state !== "running") await audio.resume();
      sessionStorage.setItem(GETTING_READY, "1");
      hearing.postMessage({ type: "load" });
    } catch (error) {
      console.error(error);
      fail(`This browser could not set up listening. A recent Chrome, Edge or Safari should work. To report this, send: "setup: ${String(error?.message ?? error).slice(0, 140)}".`);
    }
  },

  async stop() {
    if (!wanted) return;
    wanted = false;
    stopMicrophone();
    sessionStorage.removeItem(GETTING_READY);
    // The worker finishes the sentence in progress, then says it is idle.
    worker?.postMessage({ type: "flush" });
  },
};
