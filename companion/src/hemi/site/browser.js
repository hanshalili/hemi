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
      if (wanted && microphone) receive({ type: "state", state: "listening" });
      return;
    }
    if (data.type === "voiceprint") {
      asked.get(data.ask)?.(data);
      asked.delete(data.ask);
      return;
    }
    if (data.type === "error") { wanted = false; stopMicrophone(); }
    receive(data);
  });
  worker.addEventListener("error", () => {
    worker = null;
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
  },

  async start() {
    if (wanted) return;
    wanted = true;
    receive({ type: "state", state: "starting" });
    try {
      microphone = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: false, noiseSuppression: true, autoGainControl: true },
      });
    } catch {
      return fail("Hemi could not use the microphone. Allow it in your browser's address bar, then press Start again.");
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
      hearing.postMessage({ type: "load" });
    } catch {
      fail("This browser could not set up listening. A recent Chrome, Edge or Safari should work.");
    }
  },

  async stop() {
    if (!wanted) return;
    wanted = false;
    stopMicrophone();
    // The worker finishes the sentence in progress, then says it is idle.
    worker?.postMessage({ type: "flush" });
  },
};
