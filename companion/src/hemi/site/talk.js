// Conversation mode: the person talks, Hemi asks its AI and answers out loud.
//
// Hearing stays as it is everywhere else in Hemi (browser.js). This file holds what is new:
// asking Hemi's server for an answer, saying it with a voice that lives on this device, and
// telling Hemi's own voice apart from the person's so that it never answers itself.
//
// What the person says goes, as words, to Hemi's server on Cloudflare, where Gemma, an open
// model from Google, answers. Nothing is kept there. The page asks only while Conversation is
// on, and says so before the first time.

// Said at the press, so that anyone nearby hears that Hemi has started.
export const GREETING = "Hemi's listening. Talk to me.";
const PROBLEMS = {
  "used-up": "My free thinking is used up for today. It starts again at midnight, U T C.",
};
const FAILED = "Sorry, I could not get an answer just now. Try again in a moment.";

// Asks for Hemi's answer to `said`. `before` is the talk so far: [{ from: "you" | "hemi", text }].
// Answers { text } or { problem: true, text }, where the text can be said or shown as it is.
// `signal` lets the page drop the question when the person goes on talking.
export async function answerTo(said, before, { ask = fetch, signal, now = new Date() } = {}) {
  let when = "";
  try {
    when = new Intl.DateTimeFormat("en", { dateStyle: "full", timeStyle: "short" }).format(now);
  } catch { /* the answer works without the time */ }
  try {
    const response = await ask("/api/talk", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ said, before: before.slice(-12), when }),
      signal,
    });
    const body = await response.json().catch(() => ({}));
    if (response.ok && typeof body.text === "string" && body.text.trim()) return { text: body.text.trim() };
    return { problem: true, text: PROBLEMS[body.problem] ?? FAILED };
  } catch (error) {
    if (error?.name === "AbortError") return { dropped: true };
    return { problem: true, text: FAILED };
  }
}

const wordsOf = (text) => text.toLowerCase().replace(/[^a-z0-9' ]/g, " ").split(/\s+/).filter(Boolean);

// Whether a heard line is Hemi's own voice coming back through the microphone: most of its
// words are words Hemi just said. One or two common words alone prove nothing either way,
// so a very short line only counts when all of it was said.
export function echoes(heard, spoken) {
  const said = wordsOf(heard);
  if (!said.length || !spoken) return false;
  const own = new Set(wordsOf(spoken));
  const shared = said.filter((word) => own.has(word)).length;
  return said.length < 3 ? shared === said.length : shared >= said.length * 0.6;
}

// Cuts an answer into sentences. Each is said on its own, so the first one starts at once
// and Stop takes effect between two of them.
export function sentences(text) {
  return (text.match(/[^.!?…]+[.!?…]*\s*/g) ?? [text]).map((one) => one.trim()).filter(Boolean);
}

// The voice Hemi speaks with: one that lives on this device, so the words go nowhere to be
// said. Prefers the device's own language, then any English voice. Null when there is none.
export function pickVoice(voices, language = "en") {
  const local = voices.filter((voice) => voice.localService);
  const short = language.slice(0, 2).toLowerCase();
  return local.find((voice) => voice.default && voice.lang.toLowerCase().startsWith(short))
    ?? local.find((voice) => voice.lang.toLowerCase().startsWith(short))
    ?? local.find((voice) => voice.lang.toLowerCase().startsWith("en"))
    ?? null;
}

// About how long a voice takes to say something, in milliseconds. Some browsers never report
// that speech has ended, so the page stops waiting after this long.
export const sayingTime = (text) => 1500 + text.length * 90;

// Hemi's mouth. `speech` is the browser's speechSynthesis, and `Utterance` its
// SpeechSynthesisUtterance; both are passed in so that tests can use pretend ones.
// It keeps what was said and when, which is what tells Hemi's voice from the person's.
export class Mouth {
  constructor(speech, Utterance, clock = () => Date.now()) {
    this.speech = speech;
    this.Utterance = Utterance;
    this.clock = clock;
    this.said = []; // { text, from, to }: what was said out loud and between which moments
    this.speaking = false;
    this.turn = 0;
  }

  get canSpeak() {
    try { return Boolean(this.speech && this.Utterance && pickVoice(this.speech.getVoices(), globalThis.navigator?.language)); } catch { return false; }
  }

  // Says the text, sentence by sentence. Resolves when it is done, was stopped, or cannot be
  // said on this device. Must first be called from a press: browsers require that.
  say(text) {
    this.hush();
    const turn = this.turn;
    let voice = null;
    try { voice = pickVoice(this.speech.getVoices(), globalThis.navigator?.language); } catch { /* no speech here */ }
    if (!voice) return Promise.resolve(false);
    const parts = sentences(text);
    const record = { text, from: this.clock(), to: Infinity };
    this.said.push(record);
    this.said = this.said.slice(-6);
    this.speaking = true;
    return new Promise((resolve) => {
      let timer = 0;
      const done = (finished) => {
        clearTimeout(timer);
        if (record.to === Infinity) record.to = this.clock();
        if (turn === this.turn) this.speaking = false;
        resolve(finished);
      };
      const next = (at) => {
        clearTimeout(timer);
        if (turn !== this.turn) return done(false);
        if (at >= parts.length) return done(true);
        const line = new this.Utterance(parts[at]);
        line.voice = voice;
        line.lang = voice.lang;
        line.volume = 0.9;
        let moved = false;
        const on = () => { if (!moved) { moved = true; next(at + 1); } };
        line.onend = on;
        line.onerror = on;
        timer = setTimeout(on, sayingTime(parts[at]));
        try { this.speech.speak(line); } catch { done(false); }
      };
      next(0);
    });
  }

  // Stops talking at once.
  hush() {
    this.turn += 1;
    this.speaking = false;
    const now = this.clock();
    for (const record of this.said) if (record.to === Infinity) record.to = now;
    try { this.speech?.cancel(); } catch { /* nothing was being said */ }
  }

  // Whether a line that began at `startedAt` and reads `text` is Hemi's own voice. The page
  // closes Hemi's ears while it speaks, where it can. This is for what still gets through: a
  // line that began while Hemi was speaking, or one soon after that repeats Hemi's words.
  // A quick reply that begins just as Hemi finishes is the person, and is kept.
  isOwn(text, startedAt, now = this.clock()) {
    for (const record of this.said) {
      const to = record.to === Infinity ? now : record.to;
      if (startedAt >= record.from - 300 && startedAt < to - 400) return true;
      if (now - to < 15000 && echoes(text, record.text)) return true;
    }
    return false;
  }
}
