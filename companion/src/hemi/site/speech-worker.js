// Turns sound into words inside the browser, off the page's main thread.
//
// The models it needs are downloaded once from Hugging Face and then run here, on this device.
// It works twice. While people talk it writes live words, cut at every pause, so that there is
// something to read. After Stop it goes back over the whole recording (recording.js), cuts it at
// its quietest moments (cutting.js) and writes the words again, with far fewer mistakes.
//
// Usually the words come from the cloud, both times: the sound goes to Hemi's server
// (src/hemi/cloud/words.js) and on to Whisper at Cloudflare, which sends back the words and
// keeps nothing. Then no speech model is downloaded. With "Keep sound on this device" nothing
// is sent and that model does it all. Finding where speech starts and stops, and telling
// voices apart, always stay here.
import { FRAME, gainFor, plan } from "./cutting.js";
import { pieces as recorded, sound as recordedSound } from "./recording.js";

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
// As on the Mac, for the reasons in local_speech.py. Only a pause has to be longer here to end a line.
const SPEECH_THRESHOLD = 0.25;
const END_OF_SPEECH_PIECES = Math.round((0.9 * RATE) / PIECE);
const LEAD_IN_PIECES = Math.round((0.8 * RATE) / PIECE);
const MAX_SEGMENT_PIECES = Math.round((20 * RATE) / PIECE);
// The longest piece of a finished recording, in seconds. The server takes at most 25.
const LONGEST_PIECE = 24;
const LONGEST_DEVICE_PIECE = 20;
// How many pieces are with the cloud at once.
const CLOUD_AT_ONCE = 3;
const DETECTOR_WAIT = 8000;
// Live words from the cloud come a stretch at a time. A stretch ends at a shorter pause than on
// the device, shorter still once it is long, so that words keep appearing for someone who
// hardly pauses.
const CLOUD_PAUSE_PIECES = Math.round((0.6 * RATE) / PIECE);
const CLOUD_BREATH_PIECES = Math.round((0.2 * RATE) / PIECE);
const CLOUD_LONG_PIECES = Math.round((5 * RATE) / PIECE);
const CLOUD_LONGEST_PIECES = Math.round((9 * RATE) / PIECE);
const LIVE_WAIT = 15000;
// When the day's share of live words is used up, only a stretch this short is still looked at
// while people talk, in case it is someone saying "stop".
const MAX_ASIDE_SAMPLES = 3 * RATE;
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
// "live" is whether this device writes words while people talk, and "liveCloud" whether the cloud
// does. With the cloud on the speech model is not downloaded. On a phone that model is also what
// most often made the page restart.
let wanted = { light: false, small: false, voices: true, cloud: false, live: true, liveCloud: false };
// True once the cloud's free day is used up, until the page is loaded again.
let cloudStopped = false;
// True after the live words failed, until the next session. The recording goes on without them.
let liveStopped = false;
// True once the day's share of live words from the cloud is used up, until the page is loaded
// again. The words of the finished recording have a share of their own.
let cloudLiveOver = false;
let deviceWords = null;
let needsModel = false; // true once this device's own speech model was asked for
// With the cloud on, nothing the person waits for is being downloaded, so nothing is said.
const quietly = () => wanted.cloud && !needsModel;
let detect = null;
let detectAfresh = null; // forgets what the detector heard before
let transcribe = null;

// Sends one stretch of speech to Hemi's server and answers its words. Sound travels as plain
// 16 bit numbers, the smallest form that loses nothing Whisper can hear.
async function cloudWords(samples, live = false) {
  const sound = new Int16Array(samples.length);
  for (let i = 0; i < samples.length; i += 1) sound[i] = Math.max(-1, Math.min(1, samples[i])) * 32767;
  const response = await fetch(live ? `${CLOUD_WORDS}?live=1` : CLOUD_WORDS, {
    method: "POST", headers: { "content-type": "application/octet-stream" }, body: sound,
    ...(live ? { signal: AbortSignal.timeout(LIVE_WAIT) } : {}),
  });
  if (response.status === 429) throw Object.assign(new Error("used up"), { usedUp: true });
  if (!response.ok) throw new Error(`the server answered ${response.status}`);
  return String((await response.json()).text ?? "").trim();
}

// The words of one piece from the cloud. A bad connection gets three tries.
async function patientCloudWords(samples) {
  for (let tries = 1; ; tries += 1) {
    try {
      return await cloudWords(samples);
    } catch (error) {
      if (error.usedUp || tries === 3) throw error;
      await new Promise((resolve) => setTimeout(resolve, 1000 * tries));
    }
  }
}

// `ears` is what the page asked for: { light, small, voices, cloud, live }. "light" uses a
// smaller copy of the usual speech model, "small" a smaller model, and without "voices" nobody
// is told apart.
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
    if (percent === lastShown || percent >= 100 || quietly()) return;
    lastShown = percent;
    tell({ type: "notice", text: `Getting Hemi's ears ready, once. ${percent}% of about ${Math.round(total / 1e6)} MB.` });
  };

  const light = ears.light || ears.small;
  // The graphics chip is faster, but in Safari and on every iPhone and iPad browser it has run
  // out of memory and taken the page down with it. There Hemi uses the slower, steady way.
  const fast = !APPLE_BROWSER && !light && Boolean(await navigator.gpu?.requestAdapter().catch(() => null));
  mode = `${fast ? "graphics chip" : "processor"}, ${ears.cloud ? "cloud" : ears.better ? "better" : ears.small ? "small" : light ? "light" : "full"} ears, voices ${ears.voices ? "on" : "off"}`;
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
  // The speech model of this device. With the cloud on it is fetched only when the cloud's
  // free day is used up.
  let onDevice = null;
  deviceWords = () => (onDevice ??= (async () => {
    needsModel = true;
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
  })().catch((error) => { onDevice = null; throw error; }));

  const rate = new Tensor("int64", [RATE], []);
  let memory = new Tensor("float32", new Float32Array(2 * 128), [2, 1, 128]);
  // This detector was trained to see the last 64 samples of the piece before, in front of each
  // piece. Without them it misses most speech once there is any noise in the room.
  const CONTEXT = 64;
  let before = new Float32Array(CONTEXT);
  detectAfresh = () => {
    memory = new Tensor("float32", new Float32Array(2 * 128), [2, 1, 128]);
    before = new Float32Array(CONTEXT);
  };
  detect = async (piece) => {
    const input = new Float32Array(CONTEXT + piece.length);
    input.set(before);
    input.set(piece, CONTEXT);
    before = piece.slice(-CONTEXT);
    const { stateN, output } = await detector({ input: new Tensor("float32", input, [1, input.length]), sr: rate, state: memory });
    memory = stateN;
    return output.data[0];
  };
  transcribe = async (samples) => (await deviceWords())(samples);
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
let open = null; // { pieces, startedAt, from, quiet, speech }
let marks = []; // who spoke when in this recording: { id, start, end, speaker }, in frames
let conversation = null;
let lastSpeech = 0;
let previewDue = 0;
let count = 0;
let tracker; // undefined until a conversation starts, null when voices cannot be told apart
let trackerFor = null; // the conversation a tracker is on its way for
let turnsHeard = []; // { id, label, voice, said }
let numbers = new Map(); // a voice Hemi has no name for, to its "Person" number
let highestNumber = 0; // the highest "Person" number given in this conversation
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
  if (!numbers.has(voice)) numbers.set(voice, highestNumber += 1);
  return { speaker: `Person ${numbers.get(voice)}`, known: false };
}

// What to call the voice of a line just heard: its name when Hemi knows it, a number when it
// can only tell the voice apart, and nothing when it cannot tell whose voice it is.
function called(person, voice) {
  if (person) return { speaker: person, known: true };
  if (!tracker?.toldApart(voice)) return { speaker: "", known: false };
  return numbered(voice);
}

function marked(id, speaker) {
  const mark = marks.find((one) => one.id === id);
  if (mark) mark.speaker = speaker;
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
      if (!kept.has(voice)) kept.set(voice, highestNumber += 1);
      answer = { speaker: `Person ${kept.get(voice)}`, known: false };
    }
    if (turn.voice !== null && answer.speaker.startsWith("Person ")) {
      const counts = live.get(turn.voice) ?? live.set(turn.voice, new Map()).get(turn.voice);
      counts.set(kept.get(voice), (counts.get(kept.get(voice)) ?? 0) + 1);
    }
    marked(turn.id, answer.speaker);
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
      marked(turn.id, turn.said);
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
  highestNumber = 0;
  lookBackDue = 0;
}

// Live words from the cloud. Each stretch is sent the moment it ends and nobody waits for the
// answer, but the lines appear in the order they were said. An answer that comes after Stop is
// dropped: by then the whole recording is being written down.
let session = 0;
let coming = 0; // stretches whose words are still on their way
let shown = Promise.resolve();
function speech() {
  tell({ type: "speech", on: Boolean(open) || coming > 0 });
}
function liveFromCloud(samples, entry, line) {
  const now = session;
  coming += 1;
  const asked = cloudWords(samples, true).catch((error) => {
    if (error.usedUp && !cloudLiveOver) {
      cloudLiveOver = true;
      if (now === session) tell({ type: "live", on: false });
    }
    return "";
  });
  shown = shown.then(async () => {
    const text = await asked;
    if (now !== session) return;
    coming -= 1;
    // The name may have been corrected while the words were on their way.
    if (text) tell({ type: "heard", ...line, speaker: entry.said, known: entry.known, text });
    speech();
  });
}

async function finish(segment) {
  // Drop the quiet tail, which only gives the model room to invent words.
  const pieces = segment.pieces.slice(0, segment.pieces.length - Math.max(0, segment.quiet - 3));
  const samples = join(pieces);
  if (segment.speech * PIECE < MIN_TURN_SAMPLES) return;
  if (!conversation) forgetHeard();
  conversation ??= crypto.randomUUID();
  if (tracker === undefined) {
    if (wanted.live) tracker = await startTracker();
    else if (trackerFor !== conversation) {
      // Nobody waits for the voice model here. Until it has arrived, lines carry no name.
      const now = trackerFor = conversation;
      startTracker().then((following) => { if (conversation === now && tracker === undefined) tracker = following; });
    }
  }
  // On a slow device, words come before names: skip the voices when sound is piling up.
  const behind = waiting.length > VOICES_BEHIND_PIECES;
  const turns = tracker && !behind
    ? await tracker.turns(samples)
    : [{ start: 0, end: samples.length, label: null, person: null, voice: null }];
  for (const turn of turns) {
    if (turn.end - turn.start < MIN_TURN_SAMPLES) continue;
    const words = samples.subarray(turn.start, turn.end);
    let text = "";
    if (wanted.live) {
      text = await transcribe(words);
      if (!text) continue;
    } else if (wanted.liveCloud && !cloudStopped && cloudLiveOver && words.length <= MAX_ASIDE_SAMPLES) {
      // Not awaited: the page only needs to know if someone said stop.
      cloudWords(words).then((aside) => tell({ type: "aside", text: aside })).catch(() => {});
    }
    count += 1;
    const id = `${conversation}-${count}`;
    const { speaker, known } = called(turn.person, turn.voice);
    marks.push({ id, start: segment.from + Math.round(turn.start / PIECE), end: segment.from + Math.round(turn.end / PIECE), speaker });
    const entry = { id, label: turn.label, voice: turn.voice, said: speaker, known };
    if (turn.label) turnsHeard.push(entry);
    const line = { id, conversation, guess: Boolean(turn.label), at: new Date(segment.startedAt + (turn.start / RATE) * 1000).toISOString() };
    if (text) tell({ type: "heard", ...line, speaker, known, text });
    else if (wanted.liveCloud && !cloudStopped && !cloudLiveOver) liveFromCloud(words, entry, line);
  }
  if (tracker && !behind && turnsHeard.length && performance.now() >= lookBackDue) lookBack(false);
}

function highest(samples) {
  let most = 0;
  for (const sample of samples) most = Math.max(most, Math.abs(sample));
  return most;
}

function louder(samples, gain) {
  if (gain > 1) for (let i = 0; i < samples.length; i += 1) samples[i] = Math.max(-1, Math.min(1, gain * samples[i]));
}

// The loudest the last while has been, which fades slowly. Quiet sound is made louder by it, so
// that live words do not depend on how loud a microphone is.
let level = 0;
async function hear({ samples, at, frame }) {
  level = Math.max(0.9985 * level, highest(samples));
  if (level > 0.0003) louder(samples, Math.min(20, 0.4 / level));
  if (lastSpeech && !open && at - lastSpeech >= CONVERSATION_GAP) {
    settleNames();
    if (conversation) tell({ type: "ended" });
    conversation = null;
    lastSpeech = 0;
  }
  const speaking = (await detect(samples)) >= SPEECH_THRESHOLD;
  if (!open) {
    if (speaking) {
      open = { pieces: [...recent, samples], startedAt: at - recent.length * 32, from: frame - recent.length, quiet: 0, speech: 1 };
      recent = [];
      speech();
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
  const long = open.pieces.length;
  const over = wanted.liveCloud && !cloudLiveOver
    ? open.quiet >= (long >= CLOUD_LONG_PIECES ? CLOUD_BREATH_PIECES : CLOUD_PAUSE_PIECES) || long >= CLOUD_LONGEST_PIECES
    : open.quiet >= END_OF_SPEECH_PIECES || long >= MAX_SEGMENT_PIECES;
  if (over) {
    const segment = open;
    open = null;
    await finish(segment);
    speech();
    return;
  }
  if (!wanted.live) return;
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
        if (!liveStopped) await hear(next);
      } else if (next.type === "rewrite") {
        await rewrite(next);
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
        tell({ type: "flushed", marks });
        marks = [];
        session += 1;
        coming = 0;
        speech();
        liveStopped = false;
        level = 0;
        detectAfresh();
      }
    }
  } catch (error) {
    // The recording does not depend on any of this. Only the live words stop.
    liveStopped = true;
    open = null;
    tracker = undefined;
    turnsHeard = [];
    numbers = new Map();
    highestNumber = 0;
    lookBackDue = 0;
    tell({ type: "notice", text: `The live words stopped, but Hemi is still recording. It writes everything down after you press Stop.${report(error)}` });
    console.error(error);
  } finally {
    working = false;
  }
  if (waiting.length) work();
}

// The words of a finished recording, by recording, so that a second try after a lost
// connection does not send, or charge for, what was already written down.
const written = new Map();

// Goes back over a finished recording and writes it down. `job` is { id, startedAt, spare,
// marks, cloud }: the sound that is only in memory, who spoke when, and whether the people in
// it were told that its sound goes to the cloud.
async function rewrite(job) {
  try {
    // The speech detector is a small download. On a bad connection the cloud does not wait for
    // it: the recording is then cut by loudness alone.
    if (!detect) await Promise.race([Promise.resolve(ready).catch(() => null), new Promise((resolve) => setTimeout(resolve, DETECTOR_WAIT))]);
    const hears = detect;
    detectAfresh?.();
    const loud = [];
    const spoken = [];
    // Some microphones, an iPhone's in a browser above all, give very quiet sound.
    const peaks = [];
    for await (const piece of recorded(job.id, job.spare)) {
      for (let at = 0; at < piece.length; at += FRAME) peaks.push(highest(piece.subarray(at, at + FRAME)) / 32768);
    }
    const gain = gainFor(peaks);
    let rest = new Float32Array(0);
    const look = async (frame) => {
      if (hears) spoken.push((await hears(frame)) >= SPEECH_THRESHOLD);
      loud.push(Math.sqrt(frame.reduce((sum, sample) => sum + sample * sample, 0) / FRAME));
    };
    for await (const piece of recorded(job.id, job.spare)) {
      const samples = join([rest, Float32Array.from(piece, (sample) => (gain * sample) / 32768)]);
      let at = 0;
      for (; at + FRAME <= samples.length; at += FRAME) await look(samples.slice(at, at + FRAME));
      rest = samples.slice(at);
    }
    let useCloud = Boolean(job.cloud) && !cloudStopped;
    const done = written.get(job.id) ?? written.set(job.id, new Map()).get(job.id);
    const cut = plan({ loud, spoken: hears ? spoken : null, turns: job.marks, most: useCloud ? LONGEST_PIECE : LONGEST_DEVICE_PIECE });
    let finished = 0;
    tell({ type: "progress", done: 0, total: cut.length });
    const write = async (piece) => {
      const name = JSON.stringify(piece.parts);
      if (!done.has(name)) {
        const samples = join(await Promise.all(piece.parts.map(([start, end]) => recordedSound(job.id, start * FRAME, end * FRAME, job.spare))));
        louder(samples, Math.min(40, Math.max(1, 0.7 / highest(samples))));
        let text = null;
        if (useCloud) {
          try {
            text = await patientCloudWords(samples);
          } catch (error) {
            if (!error.usedUp) throw Object.assign(error, { cloud: true });
            if (useCloud) {
              useCloud = false;
              cloudStopped = true;
              tell({ type: "cloud", on: false });
              tell({ type: "notice", text: "The free cloud allowance is used up for today, so Hemi is writing the rest down on this device. The first time, that needs a download." });
            }
          }
        }
        done.set(name, text ?? await onThisDevice(samples));
      }
      finished += 1;
      tell({ type: "progress", done: finished, total: cut.length });
    };
    const queue = [...cut];
    const worker = async () => { while (queue.length) await write(queue.shift()); };
    // One at a time on the device, where a second would only slow the first down.
    await Promise.all(Array.from({ length: useCloud ? CLOUD_AT_ONCE : 1 }, worker));
    tell({
      type: "rewritten", recording: job.id,
      turns: cut.map((piece) => ({
        at: new Date(job.startedAt + piece.parts[0][0] * 32).toISOString(),
        start: piece.parts[0][0] * 0.032, speaker: piece.speaker, from: piece.from,
        text: done.get(JSON.stringify(piece.parts)),
      })).filter(({ text }) => text),
    });
    written.delete(job.id);
  } catch (error) {
    console.error(error);
    tell({ type: "unwritten", recording: job.id, cloud: error.cloud === true, why: report(error) });
  }
}

// A speech model on this device can hold only one piece at a time.
let busy = Promise.resolve();
function onThisDevice(samples) {
  const next = busy.catch(() => {}).then(async () => {
    needsModel = true;
    ready ??= load(wanted);
    try { await ready; } catch (error) { ready = null; throw error; }
    return transcribe(samples);
  });
  busy = next;
  return next;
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
    if (data.ears?.live) liveStopped = false;
    wanted = data.ears ?? wanted;
    ready ??= load(wanted);
    // The person may switch the cloud on or off between sessions without loading the page again.
    const prepared = ready.then(async () => {
      if (!wanted.live) return;
      try {
        await deviceWords();
      } catch (error) {
        // Without the speech model there are no live words. The recording goes on.
        liveStopped = true;
        console.error(error);
        tell({ type: "notice", text: `Hemi could not get its live words ready, but it is still recording. It tries again after you press Stop.${report(error)}` });
      }
    });
    // A slow connection looks the same as a stuck page. Say what Hemi is doing while it waits.
    const waited = setInterval(() => {
      if (!quietly()) tell({ type: "notice", text: `Still getting Hemi's ears ready (${step}). The first time can take a few minutes on a phone.` });
    }, 30000);
    prepared.finally(() => clearInterval(waited)).catch(() => null);
    try {
      await prepared;
      tell({ type: "ready" });
      if (waiting.length) work();
      // Fetch the voice model now, so that the first words do not wait for it.
      if (wanted.voices) {
        tell({ type: "stage", stage: "voices" });
        voices().then((ears) => ears.voiceModel()).then(() => tell({ type: "stage", stage: "voices-ready" })).catch(() => null);
      }
    } catch (error) {
      ready = null;
      console.error(error);
      // The cloud can write the recording down without any of this.
      const needed = !quietly() || waiting.some(({ type }) => type === "rewrite");
      waiting.length = 0;
      if (needed) tell({ type: "not-ready", why: report(error) });
    }
    return;
  }
  if (data.type === "audio" && waiting.length >= MAX_WAITING_PIECES) return;
  if (!detect && quietly() && data.type === "flush") {
    // Nothing was looked at while people talked. The recording has it all.
    waiting.length = 0;
    tell({ type: "flushed", marks: [] });
    return;
  }
  waiting.push(data);
  if (detect || (data.type === "rewrite" && data.cloud)) work();
});
