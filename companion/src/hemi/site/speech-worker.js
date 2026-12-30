// Turns sound into words inside the browser, off the page's main thread.
//
// The speech models are downloaded once from Hugging Face and then run here, on this device.
// Sound and words are sent nowhere, with one exception that is off unless the person turns it
// on: with "Better words from the cloud", each stretch of speech goes to Hemi's server
// (src/hemi/cloud/words.js) and on to Whisper at Cloudflare, which sends back the words and
// keeps nothing. Finding where speech starts and stops, and telling voices apart, stay here.
const LIBRARY = "https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.4.0";
const DETECTOR = "onnx-community/silero-vad";
const TRANSCRIBER = "onnx-community/moonshine-base-ONNX";
// A quarter of the size, for a device where the usual model made the page restart.
const SMALL_TRANSCRIBER = "onnx-community/moonshine-tiny-ONNX";
// "Better ears", for a computer whose owner chose them: NVIDIA's Parakeet v2 (English, CC-BY-4.0),
// run by parakeet.js (MIT). A 660 MB download and about 2.6 GB of memory, for a third of the
// mistakes: 2.9% of words wrong close up and 19.0% across a room, where Moonshine base gets
// 13.8% and 40.8% (the 48 recordings of evals/listening/browser_words.mjs, in Chrome).
const BETTER_LIBRARY = "https://cdn.jsdelivr.net/npm/parakeet.js@1.4.4/+esm";
const BETTER_TRANSCRIBER = "parakeet-tdt-0.6b-v2";

const RATE = 16000;
const PIECE = 512;
// The same choices as the Mac version, for the same reasons. See docs/architecture.md.
const SPEECH_THRESHOLD = 0.25;
const END_OF_SPEECH_PIECES = Math.round((0.9 * RATE) / PIECE);
const LEAD_IN_PIECES = Math.round((0.8 * RATE) / PIECE);
const MAX_SEGMENT_PIECES = Math.round((20 * RATE) / PIECE);
// Words from the cloud come only when a stretch of speech is finished, so a long one is cut
// sooner there: nobody should wait 20 seconds to see what was said.
const MAX_CLOUD_SEGMENT_PIECES = Math.round((12 * RATE) / PIECE);
const CLOUD_WORDS = new URL("api/words", import.meta.url);
const MIN_TURN_SAMPLES = RATE / 4;
const MIN_PREVIEW_SAMPLES = RATE;
const MIN_PREVIEW_WAIT = 700;
const CONVERSATION_GAP = 2 * 60 * 1000;
const MAX_WAITING_PIECES = (60 * RATE) / PIECE;

const tell = (message) => postMessage(message);

// Telling voices apart is in its own file and is loaded only when Hemi knows somebody.
const voices = () => import("./voice-ears.js");
// While people talk, Hemi goes back over the whole conversation this often, in milliseconds.
const LOOK_BACK_EVERY = 5000;
const VOICES_BEHIND_PIECES = Math.round((3 * RATE) / PIECE);

// Safari, and every browser on an iPhone or iPad, which are Safari underneath.
const APPLE_BROWSER = /iPhone|iPad|iPod/.test(navigator.userAgent)
  || (/AppleWebKit/.test(navigator.userAgent) && !/Chrome|Chromium|Edg|Android/.test(navigator.userAgent));
let step = "starting";
let mode = "not chosen";
let ready = null;
let wanted = { light: false, small: false, voices: true, cloud: false };
// True while words come from the cloud. It turns false, until the page is loaded again, when
// the day's free allowance is used up or the server cannot be reached.
let cloud = false;
let cloudStopped = false;
let deviceWords = null;
let detect = null;
let transcribe = null;

// Sends one stretch of speech to Hemi's server and answers its words. Sound travels as plain
// 16 bit numbers, the smallest form that loses nothing Whisper can hear.
async function cloudWords(samples) {
  const sound = new Int16Array(samples.length);
  for (let i = 0; i < samples.length; i += 1) sound[i] = Math.max(-1, Math.min(1, samples[i])) * 32767;
  const response = await fetch(CLOUD_WORDS, { method: "POST", headers: { "content-type": "application/octet-stream" }, body: sound });
  if (response.status === 429) throw Object.assign(new Error("used up"), { usedUp: true });
  if (!response.ok) throw new Error(`the server answered ${response.status}`);
  return String((await response.json()).text ?? "").trim();
}

// `ears` is what the page asked for: { light, small, voices, cloud }. "light" uses a smaller
// copy of the usual speech model, "small" a smaller model, without "voices" nobody is told
// apart, and with "cloud" the words come from Whisper on Cloudflare instead of this device.
async function load(ears) {
  const { AutoModel, Tensor, pipeline } = await import(LIBRARY);
  const sizes = new Map();
  let lastShown = -1;
  const progress = (event) => {
    if (event.status !== "progress" || !event.total) return;
    sizes.set(event.file, [event.loaded, event.total]);
    let loaded = 0;
    let total = 0;
    for (const [fileLoaded, fileTotal] of sizes.values()) { loaded += fileLoaded; total += fileTotal; }
    const percent = Math.floor((100 * loaded) / total);
    if (percent === lastShown || percent >= 100) return;
    lastShown = percent;
    tell({ type: "notice", text: `Getting Hemi's ears ready, once. ${percent}% of about ${Math.round(total / 1e6)} MB.` });
  };

  const light = ears.light || ears.small;
  // The graphics chip is faster, but in Safari and on every iPhone and iPad browser it has run
  // out of memory and taken the page down with it. There Hemi uses the slower, steady way.
  const fast = !APPLE_BROWSER && !light && Boolean(await navigator.gpu?.requestAdapter().catch(() => null));
  cloud = Boolean(ears.cloud) && !cloudStopped;
  mode = `${fast ? "graphics chip" : "processor"}, ${cloud ? "cloud" : ears.better ? "better" : ears.small ? "small" : light ? "light" : "full"} ears, voices ${ears.voices ? "on" : "off"}`;
  step = "loading the speech detector";
  const detector = await AutoModel.from_pretrained(DETECTOR, {
    config: { model_type: "custom" }, dtype: "fp32", progress_callback: progress,
  });
  // Measured on recordings across a room (evals/listening/browser_words.mjs): the light copy
  // gets 29% of words wrong where the full one gets 27%, for half the download and far less
  // memory. The small model gets 37% wrong.
  const wordsFrom = (device) => pipeline("automatic-speech-recognition", ears.small ? SMALL_TRANSCRIBER : TRANSCRIBER, {
    device,
    dtype: { encoder_model: light ? "q8" : "fp32", decoder_model_merged: device === "webgpu" ? "q4" : "q8" },
    progress_callback: progress,
  });
  // The speech model of this device. With words from the cloud it is fetched only if the
  // cloud stops answering, so a phone is spared the download and the memory.
  let onDevice = null;
  deviceWords = () => (onDevice ??= (async () => {
    if (ears.better) {
      try {
        step = "loading the better speech model";
        const { fromHub } = await import(BETTER_LIBRARY);
        const model = await fromHub(BETTER_TRANSCRIBER, {
          backend: "wasm", encoderQuant: "int8", decoderQuant: "int8",
          progress: ({ loaded, total, file }) => progress({ status: "progress", file, loaded, total }),
        });
        const run = async (samples) => String((await model.transcribe(samples, RATE, {})).utterance_text ?? "").trim();
        step = "warming up";
        await run(new Float32Array(RATE));
        step = "listening";
        return run;
      } catch (error) {
        console.error(error);
        mode = `${mode}, after the better ears failed`;
        tell({ type: "notice", text: `Hemi could not get its better ears ready, so it is using its usual ones.${report(error)}` });
      }
    }
    step = "loading the speech model";
    let transcriber;
    try {
      transcriber = await wordsFrom(fast ? "webgpu" : "wasm");
    } catch (error) {
      if (!fast) throw error;
      console.error(error);
      mode = `${mode}, after the graphics chip failed`;
      transcriber = await wordsFrom("wasm");
    }
    step = "warming up";
    const run = async (samples) => {
      // About six and a half tokens a second is as fast as people speak. More is the model repeating itself.
      const { text } = await transcriber(samples, { max_new_tokens: Math.ceil((samples.length / RATE) * 6.5) + 8 });
      return text.trim();
    };
    // The first run is slow while the model warms up, so do it before anyone speaks.
    await run(new Float32Array(RATE));
    step = "listening";
    return run;
  })());

  const rate = new Tensor("int64", [RATE], []);
  let memory = new Tensor("float32", new Float32Array(2 * 128), [2, 1, 128]);
  // This detector was trained to see the last 64 samples of the piece before, in front of each
  // piece. Without them it misses most speech once there is any noise in the room.
  const CONTEXT = 64;
  let before = new Float32Array(CONTEXT);
  detect = async (piece) => {
    const input = new Float32Array(CONTEXT + piece.length);
    input.set(before);
    input.set(piece, CONTEXT);
    before = piece.slice(-CONTEXT);
    const { stateN, output } = await detector({ input: new Tensor("float32", input, [1, input.length]), sr: rate, state: memory });
    memory = stateN;
    return output.data[0];
  };
  transcribe = async (samples) => {
    if (cloud) {
      try {
        return await cloudWords(samples);
      } catch (first) {
        let problem = first;
        if (!first.usedUp) {
          // One hiccup on the way is not a reason to give up on the cloud.
          await new Promise((resolve) => setTimeout(resolve, 500));
          try { return await cloudWords(samples); } catch (second) { problem = second; }
        }
        cloud = false;
        cloudStopped = true;
        mode = `${mode}, after the cloud stopped`;
        console.error(problem);
        tell({ type: "cloud", on: false });
        tell({
          type: "notice",
          text: problem.usedUp
            ? "The free cloud allowance is used up for today, so Hemi is switching to the ears on this device. Nothing more is sent. The first time, they take a moment to download."
            : "Hemi could not reach the cloud, so it is switching to the ears on this device. Nothing more is sent. The first time, they take a moment to download.",
        });
      }
    }
    return (await deviceWords())(samples);
  };
  step = "listening";
}

// What to send us when something goes wrong: where Hemi was and what the browser said.
function report(error) {
  const said = String(error?.message ?? error).replace(/\s+/g, " ").slice(0, 140);
  return ` To report this, send: "${step}, ${mode}: ${said}".`;
}

function join(pieces) {
  const all = new Float32Array(pieces.reduce((length, piece) => length + piece.length, 0));
  let at = 0;
  for (const piece of pieces) { all.set(piece, at); at += piece.length; }
  return all;
}

const waiting = [];
let working = false;
let recent = [];
let open = null; // { pieces, startedAt, quiet, speech }
let conversation = null;
let lastSpeech = 0;
let previewDue = 0;
let count = 0;
let tracker; // undefined until a conversation starts, null when voices cannot be told apart
let turnsHeard = []; // { id, label, voice, said }
let numbers = new Map(); // a voice Hemi has no name for, to its "Person" number
let highest = 0; // the highest "Person" number given in this conversation
let lookBackDue = 0;
// Voices from the conversation that just ended which nobody enrolled: "Person 2" to
// { vector, seconds }. They stay here, in memory only, so that the person can be asked whether
// Hemi may remember them. They go when the next conversation starts, after a quarter of an
// hour, or when the page closes.
let justHeard = new Map();
let forgetting = null;
const REMEMBER_SECONDS = 10;
const REMEMBER_FOR = 15 * 60 * 1000;

function forgetHeard() {
  clearTimeout(forgetting);
  if (justHeard.size) tell({ type: "voices-heard", voices: [] });
  justHeard = new Map();
}

async function startTracker() {
  if (!wanted.voices) return null;
  try {
    tell({ type: "stage", stage: "voices" });
    const following = await (await voices()).trackerForConversation();
    tell({ type: "stage", stage: "voices-ready" });
    return following;
  } catch (error) {
    console.error(error);
    tell({ type: "notice", text: `Hemi could not get ready to tell voices apart, so it will not say who is talking this time.${report(error)}` });
    return null;
  }
}

// What to call a voice Hemi has no name for: "Person 1", "Person 2" and so on, in the order they
// were first heard.
function numbered(voice) {
  if (!numbers.has(voice)) numbers.set(voice, highest += 1);
  return { speaker: `Person ${numbers.get(voice)}`, known: false };
}

// What to call the voice of a line just heard: its name when Hemi knows it, a number when it
// can only tell the voice apart, and nothing when it cannot tell whose voice it is.
function called(person, voice) {
  if (person) return { speaker: person, known: true };
  if (!tracker?.toldApart(voice)) return { speaker: "", known: false };
  return numbered(voice);
}

// Hemi goes back over everything said so far, as it will when the conversation ends, and
// corrects the lines already shown. Hearing more of a voice is what lets it tell who spoke
// earlier. With `final` the answers are settled, otherwise they are still guesses.
function lookBack(final) {
  const began = performance.now();
  const settled = tracker.settle();
  // The voices are counted anew each time. Keep the number most of a voice's lines already
  // had, so that the page changes as little as possible.
  const votes = new Map();
  for (const turn of turnsHeard) {
    const { person, voice } = settled.get(turn.label);
    const number = Number(/^Person (\d+)$/.exec(turn.said)?.[1]);
    if (person || voice === null || !number) continue;
    const counts = votes.get(voice) ?? votes.set(voice, new Map()).get(voice);
    counts.set(number, (counts.get(number) ?? 0) + 1);
  }
  const kept = new Map();
  const pairs = [...votes].flatMap(([voice, counts]) => [...counts].map(([number, lines]) => ({ voice, number, lines })));
  for (const { voice, number } of pairs.sort((a, b) => b.lines - a.lines)) {
    if (!kept.has(voice) && ![...kept.values()].includes(number)) kept.set(voice, number);
  }
  const live = new Map(); // a voice as it was called while people talked, to what its lines are called now
  for (const turn of turnsHeard) {
    const { person, voice } = settled.get(turn.label);
    let answer = { speaker: "", known: false };
    if (person) answer = { speaker: person, known: true };
    else if (voice !== null) {
      if (!kept.has(voice)) kept.set(voice, highest += 1);
      answer = { speaker: `Person ${kept.get(voice)}`, known: false };
    }
    if (turn.voice !== null && answer.speaker.startsWith("Person ")) {
      const counts = live.get(turn.voice) ?? live.set(turn.voice, new Map()).get(turn.voice);
      counts.set(kept.get(voice), (counts.get(kept.get(voice)) ?? 0) + 1);
    }
    if (!final && answer.speaker !== turn.said) tell({ type: "named", id: turn.id, ...answer, guess: true });
    turn.said = answer.speaker;
    turn.known = answer.known;
    turn.settled = person ? null : voice;
  }
  if (final) {
    // Numbers given to voices that turned out to be nobody leave gaps. Count again from 1, in
    // the order people first spoke.
    const order = new Map();
    for (const turn of turnsHeard) {
      if (!turn.known && turn.said) turn.said = `Person ${order.get(turn.said) ?? order.set(turn.said, order.size + 1).get(turn.said)}`;
      tell({ type: "named", id: turn.id, speaker: turn.said, known: turn.known, guess: false });
    }
    const voices = tracker.heardVoices();
    for (const turn of turnsHeard) {
      const voice = turn.known || !turn.said ? null : voices.get(turn.settled);
      if (voice && voice.seconds >= REMEMBER_SECONDS) justHeard.set(turn.said, voice);
    }
    if (justHeard.size) {
      tell({ type: "voices-heard", voices: [...justHeard].map(([speaker, { seconds }]) => ({ speaker, seconds: Math.round(seconds) })) });
      forgetting = setTimeout(forgetHeard, REMEMBER_FOR);
    }
  }
  // Lines heard next are numbered the way this look back numbered that voice.
  numbers = new Map([...live].map(([voice, counts]) => [voice, [...counts].sort((a, b) => b[1] - a[1])[0][0]]));
  // Looking back takes longer as the conversation grows. Never let it take more than a
  // twentieth of the time.
  lookBackDue = performance.now() + Math.max(LOOK_BACK_EVERY, 20 * (performance.now() - began));
}

// Names given while people talk are guesses. This sends the settled ones.
function settleNames() {
  if (tracker && turnsHeard.length) lookBack(true);
  // The tracker holds descriptions of every voice it heard, known or not. Let them go.
  tracker = undefined;
  turnsHeard = [];
  numbers = new Map();
  highest = 0;
  lookBackDue = 0;
}

async function finish(segment) {
  // Drop the quiet tail, which only gives the model room to invent words.
  const pieces = segment.pieces.slice(0, segment.pieces.length - Math.max(0, segment.quiet - 3));
  const samples = join(pieces);
  if (segment.speech * PIECE < MIN_TURN_SAMPLES) return;
  if (!conversation) forgetHeard();
  conversation ??= crypto.randomUUID();
  if (tracker === undefined) tracker = await startTracker();
  // On a slow device, words come before names: skip the voices when sound is piling up.
  const behind = waiting.length > VOICES_BEHIND_PIECES;
  const turns = tracker && !behind
    ? await tracker.turns(samples)
    : [{ start: 0, end: samples.length, label: null, person: null, voice: null }];
  for (const turn of turns) {
    if (turn.end - turn.start < MIN_TURN_SAMPLES) continue;
    const text = await transcribe(samples.subarray(turn.start, turn.end));
    if (!text) continue;
    count += 1;
    const id = `${conversation}-${count}`;
    const { speaker, known } = called(turn.person, turn.voice);
    if (turn.label) turnsHeard.push({ id, label: turn.label, voice: turn.voice, said: speaker });
    tell({
      type: "heard", id, conversation, speaker, known, guess: Boolean(turn.label),
      at: new Date(segment.startedAt + (turn.start / RATE) * 1000).toISOString(), text,
    });
  }
  if (tracker && !behind && turnsHeard.length && performance.now() >= lookBackDue) lookBack(false);
}

async function hear({ samples, at }) {
  if (lastSpeech && !open && at - lastSpeech >= CONVERSATION_GAP) {
    settleNames();
    if (conversation) tell({ type: "ended" });
    conversation = null;
    lastSpeech = 0;
  }
  const speaking = (await detect(samples)) >= SPEECH_THRESHOLD;
  if (!open) {
    if (speaking) {
      open = { pieces: [...recent, samples], startedAt: at - recent.length * 32, quiet: 0, speech: 1 };
      recent = [];
    } else {
      recent.push(samples);
      if (recent.length > LEAD_IN_PIECES) recent.shift();
    }
    return;
  }
  open.pieces.push(samples);
  open.quiet = speaking ? 0 : open.quiet + 1;
  open.speech += speaking ? 1 : 0;
  if (speaking) lastSpeech = at;
  if (open.quiet >= END_OF_SPEECH_PIECES || open.pieces.length >= (cloud ? MAX_CLOUD_SEGMENT_PIECES : MAX_SEGMENT_PIECES)) {
    const segment = open;
    open = null;
    await finish(segment);
    return;
  }
  // Words from the cloud have no preview: each one would send the same sound again and use
  // up the day's free allowance several times faster.
  if (cloud) return;
  // Skip the preview when sound is piling up, so a slow computer still keeps up.
  if (waiting.length > 8 || performance.now() < previewDue) return;
  if (open.pieces.length * PIECE < MIN_PREVIEW_SAMPLES) return;
  const began = performance.now();
  const text = await transcribe(join(open.pieces));
  previewDue = performance.now() + Math.max(MIN_PREVIEW_WAIT, 2 * (performance.now() - began));
  if (text && open) tell({ type: "preview", text });
}

async function work() {
  if (working) return;
  working = true;
  try {
    while (waiting.length) {
      const next = waiting.shift();
      if (next.type === "audio") {
        await hear(next);
      } else {
        // The microphone was switched off. Finish what was being said, then forget the rest.
        const segment = open;
        open = null;
        recent = [];
        if (segment) await finish(segment);
        settleNames();
        if (conversation) tell({ type: "ended" });
        conversation = null;
        lastSpeech = 0;
        tell({ type: "state", state: "idle" });
      }
    }
  } catch (error) {
    waiting.length = 0;
    open = null;
    tracker = undefined;
    turnsHeard = [];
    numbers = new Map();
    highest = 0;
    lookBackDue = 0;
    tell({ type: "error", text: `Hemi's ears stopped working in this browser. Reload the page and try again.${report(error)}` });
    tell({ type: "state", state: "idle" });
    console.error(error);
  } finally {
    working = false;
  }
}

addEventListener("message", async ({ data }) => {
  if (data.type === "voiceprint") {
    // A person's voice sample, from the Voices dialog. It needs no speech model.
    try {
      tell({ type: "voiceprint", ask: data.ask, ...(await (await voices()).voiceprint(data.samples)) });
    } catch (error) {
      console.error(error);
      tell({ type: "voiceprint", ask: data.ask, problem: "failed" });
    }
    return;
  }
  if (data.type === "remember") {
    // The page asks for a voice heard in the last conversation, after that person said yes.
    const voice = justHeard.get(data.speaker);
    if (!voice) return tell({ type: "voiceprint", ask: data.ask, problem: "gone" });
    try {
      const answer = await (await voices()).checked(voice.vector);
      if (answer.vector) justHeard.delete(data.speaker);
      tell({ type: "voiceprint", ask: data.ask, ...answer });
    } catch (error) {
      console.error(error);
      tell({ type: "voiceprint", ask: data.ask, problem: "failed" });
    }
    return;
  }
  if (data.type === "load") {
    wanted = data.ears ?? wanted;
    ready ??= load(wanted);
    // The person may switch the cloud on or off between sessions without loading the page again.
    const prepared = ready.then(async () => {
      cloud = Boolean(wanted.cloud) && !cloudStopped;
      if (!cloud) await deviceWords();
    });
    // A slow connection looks the same as a stuck page. Say what Hemi is doing while it waits.
    const waited = setInterval(() => {
      tell({ type: "notice", text: `Still getting Hemi's ears ready (${step}). The first time can take a few minutes on a phone.` });
    }, 30000);
    prepared.finally(() => clearInterval(waited)).catch(() => null);
    try {
      await prepared;
      tell({ type: "ready" });
      // Fetch the voice model now, so that the first words do not wait for it.
      if (wanted.voices) {
        tell({ type: "stage", stage: "voices" });
        voices().then((ears) => ears.voiceModel()).then(() => tell({ type: "stage", stage: "voices-ready" })).catch(() => null);
      }
    } catch (error) {
      ready = null;
      console.error(error);
      tell({ type: "error", text: `Hemi could not get its ears ready. Check the internet and try again. A newer browser may also help.${report(error)}` });
      tell({ type: "state", state: "idle" });
    }
    return;
  }
  if (data.type === "audio" && waiting.length >= MAX_WAITING_PIECES) return;
  waiting.push(data);
  if (detect) work();
});
