// Follows each voice through one conversation and names the ones Hemi knows.
//
// This is `hemi/identity/tracker.py` in JavaScript, and the two must stay the same: the limits
// were tuned with the Python one, and `evals/speakers/browser.mjs` checks that they agree.
// Read the notes there before changing anything here. Two rules matter most. A wrong name is
// worse than no name. And an unknown voice is remembered only until the conversation ends.
import { RATE, unit } from "./voice-model.js";

const OTHER = -1;

export const LIMITS = {
  window: 1.5, hop: 0.25, other: 0.35, switch: 0.15, sameWindow: 0.5, newVoiceWindows: 4,
  learn: 0.4, trustPrint: 8, name: 0.5, margin: 0.15, minToName: 3, quiet: 0.25, passes: 4,
  sameVoice: 0.6, agree: 0.8,
};

const dot = (a, b) => { let sum = 0; for (let i = 0; i < a.length; i += 1) sum += a[i] * b[i]; return sum; };
const add = (into, vector, times = 1) => { for (let i = 0; i < into.length; i += 1) into[i] += times * vector[i]; return into; };
const total = (vectors, size) => vectors.reduce((sum, vector) => add(sum, vector), new Float32Array(size));

function loudness(samples) {
  if (!samples.length) return 0;
  let sum = 0;
  for (const sample of samples) sum += sample * sample;
  return Math.sqrt(sum / samples.length);
}

// The same rule as numpy's default percentile.
function percentile(values, percent) {
  const sorted = [...values].sort((a, b) => a - b);
  const at = (percent / 100) * (sorted.length - 1);
  const below = Math.floor(at);
  return sorted[below] + (sorted[Math.min(below + 1, sorted.length - 1)] - sorted[below]) * (at - below);
}

function runs(path) {
  const found = [];
  path.forEach((state, i) => {
    const last = found.at(-1);
    if (last && last.state === state) last.end = i + 1;
    else found.push({ start: i, end: i + 1, state });
  });
  return found;
}

export class VoiceTracker {
  // `describe` turns sound into a voice description. `voiceprints` is [{ person, vector }].
  constructor(describe, voiceprints, limits = LIMITS) {
    this.describe = describe;
    this.limits = limits;
    this.prints = voiceprints.map((print) => ({ person: print.person, vector: Float32Array.from(print.vector) }));
    this.size = this.prints[0]?.vector.length ?? 0;
    this.voices = this.prints.map((print) => this.voice(null, 0, print.vector));
    this.heard = [];
    this.turnCount = 0;
  }

  voice(sum, windows, expected = null) {
    return { total: sum ?? new Float32Array(this.size), windows, expected };
  }

  centre(voice) {
    if (!voice.expected) return unit(voice.total);
    return unit(add(Float32Array.from(voice.total), voice.expected, this.limits.trustPrint));
  }

  // Splits one stretch of speech by voice. Each turn is { start, end, label, person }.
  async turns(samples) {
    const { limits } = this;
    const hop = Math.trunc(limits.hop * RATE);
    const half = Math.trunc((limits.window * RATE) / 2);
    const centres = [];
    for (let at = Math.min(half, Math.trunc(samples.length / 2)); at < Math.max(1, samples.length - hop); at += hop) centres.push(at);
    const windows = centres.map((at) => samples.subarray(Math.max(0, at - half), at + half));
    const loud = windows.map(loudness);
    const floor = loud.length ? limits.quiet * percentile(loud, 90) : 0;
    const vectors = [];
    for (let i = 0; i < windows.length; i += 1) {
      const usable = loud[i] > floor && windows[i].length >= RATE / 2;
      vectors.push(usable ? await this.describe(windows[i]) : null);
    }
    if (!this.size) this.size = vectors.find(Boolean)?.length ?? 0;

    let path = this.path(vectors, this.voices.map((voice) => this.centre(voice)));
    for (let round = 0; round < 3; round += 1) {
      const fresh = this.newVoices(vectors.filter((_, i) => path[i] === OTHER));
      if (!fresh.length) break;
      this.voices.push(...fresh);
      path = this.path(vectors, this.voices.map((voice) => this.centre(voice)));
    }
    const settled = this.settled(vectors, path, this.voices.map((voice) => this.centre(voice)));
    this.voices.forEach((voice, i) => {
      for (const vector of settled[i]) add(voice.total, vector);
      voice.windows += settled[i].length;
    });

    const heard = { vectors, turns: [] };
    this.heard.push(heard);
    const found = runs(path);
    const edges = [0];
    // A turn changes halfway between the last window of one voice and the first of the next.
    for (let i = 1; i < found.length; i += 1) edges.push(Math.trunc((centres[found[i - 1].end - 1] + centres[found[i].start]) / 2));
    edges.push(samples.length);

    const turns = [];
    found.forEach((run, i) => {
      if (edges[i] >= edges[i + 1]) return;
      this.turnCount += 1;
      // Every turn has its own label, so that `people` can correct each one by itself.
      const label = `turn ${this.turnCount}`;
      heard.turns.push({ first: run.start, last: run.end, label });
      const person = run.state === OTHER ? null : this.name(this.voices[run.state]);
      // `voice` is the voice's place among those met so far, which stays the same while people talk.
      turns.push({ start: edges[i], end: edges[i + 1], label, person, voice: run.state === OTHER ? null : run.state });
    });
    if (!turns.length) {
      this.turnCount += 1;
      turns.push({ start: 0, end: samples.length, label: `turn ${this.turnCount}`, person: null, voice: null });
    }
    return turns;
  }

  // The name Hemi would give a voice right now, from `voice` on a turn. It can change as it hears more.
  nameNow(voice) {
    return voice === null ? null : this.name(this.voices[voice]);
  }

  // Whether Hemi has heard enough of a voice to tell it apart from the others. Smaller groups
  // of sound are often two people at once, or a stranger further away.
  toldApart(voice) {
    return voice !== null && this.enough(this.voices[voice]);
  }

  enough(voice) {
    return voice.windows * this.limits.hop >= this.limits.minToName;
  }

  // The settled name for every turn, by label. Call it when the conversation ends.
  people() {
    return new Map([...this.settle()].map(([label, { person }]) => [label, person]));
  }

  // The voices nobody enrolled, as the last `settle` left them: its `voice` number to
  // { vector, seconds }. This is what lets a person who was heard be remembered afterwards, if
  // they agree. Not in the Python tracker, which has no such question yet.
  heardVoices() {
    const heard = new Map();
    (this.last ?? []).forEach((voice, i) => {
      if (!voice.expected && voice.windows) heard.set(i, { vector: unit(Float32Array.from(voice.total)), seconds: voice.windows * this.limits.hop });
    });
    return heard;
  }

  // The settled answer for every turn, by label: { person, voice }. `voice` counts the voices
  // Hemi ended up with, so two turns with the same number are the same person, named or not.
  // It is null for a voice heard too little to be told apart.
  settle() {
    const { limits } = this;
    let voices = this.voices.map((voice) => this.voice(Float32Array.from(voice.total), voice.windows, voice.expected));
    let centres = voices.map((voice) => this.centre(voice));
    let paths = this.heard.map((heard) => this.path(heard.vectors, centres));
    for (let pass = 0; pass < limits.passes; pass += 1) {
      for (const voice of voices) { voice.total = new Float32Array(this.size); voice.windows = 0; }
      const unplaced = [];
      this.heard.forEach((heard, at) => {
        heard.vectors.forEach((vector, i) => { if (paths[at][i] === OTHER) unplaced.push(vector); });
        this.settled(heard.vectors, paths[at], centres).forEach((group, i) => {
          for (const vector of group) add(voices[i].total, vector);
          voices[i].windows += group.length;
        });
      });
      voices.push(...this.newVoices(unplaced));
      voices = this.merged(voices.filter((voice) => voice.windows || voice.expected));
      centres = voices.map((voice) => this.centre(voice));
      paths = this.heard.map((heard) => this.path(heard.vectors, centres));
    }

    this.last = voices;
    const names = voices.map((voice) => this.name(voice));
    const people = new Map();
    this.heard.forEach((heard, at) => {
      for (const { first, last, label } of heard.turns) {
        const states = paths[at].slice(first, last).filter((_, i) => heard.vectors[first + i]);
        people.set(label, { person: null, voice: null });
        if (!states.length) continue;
        const counts = new Map();
        for (const state of states) counts.set(state, (counts.get(state) ?? 0) + 1);
        const [top, count] = [...counts].reduce((best, entry) => (entry[1] > best[1] ? entry : best));
        if (top !== OTHER && count >= limits.agree * states.length) people.set(label, { person: names[top], voice: this.enough(voices[top]) ? top : null });
      }
    });
    return people;
  }

  // The likeliest voice for each window. OTHER when it is none of the known ones.
  path(vectors, centres) {
    if (!vectors.length) return [];
    const states = centres.length + 1;
    const scores = vectors.map((vector) => {
      const row = new Float32Array(states).fill(this.limits.other);
      if (vector) centres.forEach((centre, i) => { row[i + 1] = dot(vector, centre); });
      return row;
    });
    let best = Float32Array.from(scores[0]);
    const cameFrom = [null];
    for (let row = 1; row < vectors.length; row += 1) {
      let top = 0;
      for (let i = 1; i < states; i += 1) if (best[i] > best[top]) top = i;
      const change = Math.fround(best[top] - this.limits.switch);
      const from = new Int32Array(states);
      const next = new Float32Array(states);
      for (let i = 0; i < states; i += 1) {
        from[i] = best[i] >= change ? i : top;
        next[i] = Math.max(best[i], change) + scores[row][i];
      }
      cameFrom.push(from);
      best = next;
    }
    let at = 0;
    for (let i = 1; i < states; i += 1) if (best[i] > best[at]) at = i;
    const path = [at];
    for (let row = vectors.length - 1; row > 0; row -= 1) { at = cameFrom[row][at]; path.push(at); }
    return path.reverse().map((state) => state - 1);
  }

  // For each voice, the windows that are surely its own: well inside a turn and alike.
  settled(vectors, path, centres) {
    const groups = centres.map(() => []);
    vectors.forEach((vector, i) => {
      const state = path[i];
      if (!vector || state === OTHER) return;
      const around = path.slice(Math.max(0, i - 2), i + 3);
      if (!around.every((other) => other === state)) return;
      if (dot(vector, centres[state]) >= this.limits.learn) groups[state].push(vector);
    });
    return groups;
  }

  // Groups the windows that fit no known voice. A big enough group is somebody new.
  newVoices(unplaced) {
    const groups = unplaced.filter(Boolean).map((vector) => [vector]);
    while (groups.length > 1) {
      const centres = groups.map((group) => unit(total(group, this.size)));
      let best = -2;
      let a = 0;
      let b = 0;
      for (let i = 0; i < groups.length; i += 1) {
        for (let j = 0; j < groups.length; j += 1) {
          if (i === j) continue;
          const alike = dot(centres[i], centres[j]);
          if (alike > best) { best = alike; a = i; b = j; }
        }
      }
      if (best < this.limits.sameWindow) break;
      groups[a].push(...groups.splice(b, 1)[0]);
    }
    return groups
      .filter((group) => group.length >= this.limits.newVoiceWindows)
      .map((group) => this.voice(total(group, this.size), group.length));
  }

  // Joins voices that turned out to be one person.
  merged(voices) {
    voices = [...voices];
    for (;;) {
      let best = null;
      voices.forEach((a, i) => {
        for (let j = 0; j < i; j += 1) {
          const b = voices[j];
          if (!a.windows || !b.windows || (a.expected && b.expected)) continue;
          const alike = dot(unit(a.total), unit(b.total));
          if (!best || alike > best.alike || (alike === best.alike && (i > best.i || (i === best.i && j > best.j)))) best = { alike, i, j };
        }
      });
      if (!best || best.alike < this.limits.sameVoice) return voices;
      const a = voices[best.i];
      const b = voices[best.j];
      voices[best.j] = this.voice(add(Float32Array.from(a.total), b.total), a.windows + b.windows, a.expected ?? b.expected);
      voices.splice(best.i, 1);
    }
  }

  name(voice) {
    const { limits } = this;
    if (!this.prints.length || voice.windows * limits.hop < limits.minToName) return null;
    const evidence = unit(voice.total);
    const scores = this.prints.map((print) => dot(print.vector, evidence));
    let best = 0;
    scores.forEach((score, i) => { if (score > scores[best]) best = i; });
    const person = this.prints[best].person;
    const runnerUp = Math.max(-1, ...scores.filter((_, i) => this.prints[i].person !== person));
    return scores[best] >= limits.name && scores[best] - runnerUp >= limits.margin ? person : null;
  }
}
