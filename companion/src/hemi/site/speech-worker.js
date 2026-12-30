// Turns sound into words inside the browser, off the page's main thread.
//
// The speech models are downloaded once from Hugging Face and then run here, on this device.
// Sound and words are never sent anywhere: this file makes no request except for the models
// and the library that runs them.
const LIBRARY = "https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.4.0";
const DETECTOR = "onnx-community/silero-vad";
const TRANSCRIBER = "onnx-community/moonshine-base-ONNX";

const RATE = 16000;
const PIECE = 512;
// The same choices as the Mac version, for the same reasons. See docs/architecture.md.
const SPEECH_THRESHOLD = 0.25;
const END_OF_SPEECH_PIECES = Math.round((0.5 * RATE) / PIECE);
const LEAD_IN_PIECES = Math.round((0.8 * RATE) / PIECE);
const MAX_SEGMENT_PIECES = Math.round((20 * RATE) / PIECE);
const MIN_TURN_SAMPLES = RATE / 4;
const MIN_PREVIEW_SAMPLES = RATE;
const MIN_PREVIEW_WAIT = 700;
const CONVERSATION_GAP = 2 * 60 * 1000;
const MAX_WAITING_PIECES = (60 * RATE) / PIECE;

const tell = (message) => postMessage(message);

// Telling voices apart is in its own file and is loaded only when Hemi knows somebody.
const voices = () => import("./voice-ears.js");
const VOICES_BEHIND_PIECES = Math.round((3 * RATE) / PIECE);

let ready = null;
let detect = null;
let transcribe = null;

async function load() {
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

  const fast = Boolean(await navigator.gpu?.requestAdapter().catch(() => null));
  const detector = await AutoModel.from_pretrained(DETECTOR, {
    config: { model_type: "custom" }, dtype: "fp32", progress_callback: progress,
  });
  const transcriber = await pipeline("automatic-speech-recognition", TRANSCRIBER, {
    device: fast ? "webgpu" : "wasm",
    dtype: { encoder_model: "fp32", decoder_model_merged: fast ? "q4" : "q8" },
    progress_callback: progress,
  });

  const rate = new Tensor("int64", [RATE], []);
  let memory = new Tensor("float32", new Float32Array(2 * 128), [2, 1, 128]);
  detect = async (piece) => {
    const { stateN, output } = await detector({ input: new Tensor("float32", piece, [1, piece.length]), sr: rate, state: memory });
    memory = stateN;
    return output.data[0];
  };
  transcribe = async (samples) => {
    // About six and a half tokens a second is as fast as people speak. More is the model repeating itself.
    const { text } = await transcriber(samples, { max_new_tokens: Math.ceil((samples.length / RATE) * 6.5) + 8 });
    return text.trim();
  };
  // The first run is slow while the model warms up, so do it before anyone speaks.
  await transcribe(new Float32Array(RATE));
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

async function startTracker() {
  try {
    return await (await voices()).trackerForConversation();
  } catch (error) {
    console.error(error);
    tell({ type: "notice", text: "Hemi could not get ready to tell voices apart, so it will not say who is talking this time." });
    return null;
  }
}

// What to call a voice: its name when Hemi knows it, else "Person 1", "Person 2" and so on in
// the order they were first heard, and nothing when Hemi cannot tell whose voice it is.
function called(person, voice) {
  if (person) return { speaker: person, known: true };
  if (voice === null) return { speaker: "", known: false };
  if (!numbers.has(voice)) numbers.set(voice, Math.max(0, ...numbers.values()) + 1);
  return { speaker: `Person ${numbers.get(voice)}`, known: false };
}

// Hemi changes its mind as it hears more. This corrects the lines already shown.
function correctGuesses() {
  for (const turn of turnsHeard) {
    const { speaker, known } = called(tracker.nameNow(turn.voice), turn.voice);
    if (speaker === turn.said) continue;
    turn.said = speaker;
    tell({ type: "named", id: turn.id, speaker, known, guess: true });
  }
}

// Names given while people talk are guesses. This sends the settled ones.
function settleNames() {
  if (tracker) {
    const settled = tracker.settle();
    // Hemi goes over the whole conversation again, so its voices are counted anew. Keep the
    // "Person" number most of a voice's lines already had, so that the page changes little.
    const votes = new Map();
    for (const turn of turnsHeard) {
      const { person, voice } = settled.get(turn.label);
      const number = /^Person (\d+)$/.exec(turn.said)?.[1];
      if (person || voice === null || !number) continue;
      const counts = votes.get(voice) ?? votes.set(voice, new Map()).get(voice);
      counts.set(Number(number), (counts.get(Number(number)) ?? 0) + 1);
    }
    numbers = new Map();
    const pairs = [...votes].flatMap(([voice, counts]) => [...counts].map(([number, lines]) => ({ voice, number, lines })));
    for (const { voice, number } of pairs.sort((a, b) => b.lines - a.lines)) {
      if (!numbers.has(voice) && ![...numbers.values()].includes(number)) numbers.set(voice, number);
    }
    for (const turn of turnsHeard) {
      const { person, voice } = settled.get(turn.label);
      tell({ type: "named", id: turn.id, ...called(person, voice), guess: false });
    }
  }
  // The tracker holds descriptions of every voice it heard, known or not. Let them go.
  tracker = undefined;
  turnsHeard = [];
  numbers = new Map();
}

async function finish(segment) {
  // Drop the quiet tail, which only gives the model room to invent words.
  const pieces = segment.pieces.slice(0, segment.pieces.length - Math.max(0, segment.quiet - 3));
  const samples = join(pieces);
  if (segment.speech * PIECE < MIN_TURN_SAMPLES) return;
  conversation ??= crypto.randomUUID();
  if (tracker === undefined) tracker = await startTracker();
  // On a slow device, words come before names: skip the voices when sound is piling up.
  const behind = waiting.length > VOICES_BEHIND_PIECES;
  const turns = tracker && !behind
    ? await tracker.turns(samples)
    : [{ start: 0, end: samples.length, label: null, person: null, voice: null }];
  if (tracker && !behind) correctGuesses();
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
  if (open.quiet >= END_OF_SPEECH_PIECES || open.pieces.length >= MAX_SEGMENT_PIECES) {
    const segment = open;
    open = null;
    await finish(segment);
    return;
  }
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
    tell({ type: "error", text: "Hemi's ears stopped working in this browser. Reload the page and try again." });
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
  if (data.type === "load") {
    ready ??= load();
    try {
      await ready;
      tell({ type: "ready" });
      // Fetch the voice model now, so that the first words do not wait for it.
      voices().then((ears) => ears.voiceModel()).catch(() => null);
    } catch (error) {
      ready = null;
      console.error(error);
      tell({ type: "error", text: "Hemi could not get its ears ready. Check the internet and try again. A newer browser may also help." });
      tell({ type: "state", state: "idle" });
    }
    return;
  }
  if (data.type === "audio" && waiting.length >= MAX_WAITING_PIECES) return;
  waiting.push(data);
  if (detect) work();
});
