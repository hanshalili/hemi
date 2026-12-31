// Decides where to cut a finished recording before a speech model writes it down.
//
// A speech model makes far fewer mistakes when it hears whole sentences. While people talk,
// Hemi has to cut at every short pause. With the whole recording at hand it can cut at the
// quietest moments, long silences can be left out, and nothing is cut in the middle of a word
// unless someone talks for the whole length of a piece without a breath.
//
// Everything here is counted in frames of 512 samples (32 ms), the detector's own step.
export const FRAME = 512;
const PER_SECOND = 16000 / FRAME;
const frames = (seconds) => Math.round(seconds * PER_SECOND);
// Silence longer than this is left out, except for the edges, which hold soft first sounds.
const PAUSE = frames(2);
const EDGE = frames(0.8);
// Speech after a longer silence than this starts a new line.
const NEW_LINE = frames(5);
const LEAST_SPEECH = frames(0.25);
// Sound the detector does not call speech counts too when it is this much louder than the room,
// for this long. A quiet or unusual voice must not be thrown away because a detector missed it.
const ABOVE_THE_ROOM = 4;
// Without a detector, loudness decides alone, and anything clearly above the room is kept.
const ABOVE_WITHOUT_DETECTOR = 2;
const LEAST_LOUD = frames(0.8);

function quantile(values, share) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor((sorted.length - 1) * share)] ?? 0;
}

// How much louder to make a recording so that a detector and a speech model hear it at the
// level they were trained on. `peaks` is the highest sample of each frame.
export function gainFor(peaks) {
  const loudest = quantile(peaks, 0.98);
  return loudest > 0.0003 ? Math.min(40, Math.max(1, 0.5 / loudest)) : 1;
}

// The middle of the quietest quarter of a second between two frames.
function quietest(loud, from, to) {
  const wide = 4;
  let best = to;
  let least = Infinity;
  for (let at = from; at < to; at += 1) {
    let sum = 0;
    for (let i = Math.max(0, at - wide); i < Math.min(loud.length, at + wide); i += 1) sum += loud[i];
    if (sum <= least) { least = sum; best = at; }
  }
  return best;
}

// Where people speak, with the long silences left out: [[first, last], ...].
function stretches(spoken, loud) {
  const found = [];
  let last = null;
  const speech = spoken ? quantile(loud.filter((_, at) => spoken[at]), 0.5) : 0;
  const above = Math.max((spoken ? ABOVE_THE_ROOM : ABOVE_WITHOUT_DETECTOR) * quantile(loud, 0.2), 0.25 * speech, 0.0003);
  loud.forEach((level, at) => {
    const heard = spoken?.[at] ? 1 : 0;
    if (!heard && level < above) return;
    if (!last || at - last.end > PAUSE) found.push(last = { start: at, end: at, speech: 0, loud: 0 });
    last.end = at + 1;
    last.speech += heard;
    last.loud += 1;
  });
  const real = found.filter((one) => one.speech >= LEAST_SPEECH || one.loud >= (spoken ? LEAST_LOUD : LEAST_SPEECH));
  return real.map(({ start, end }, i) => [
    Math.max(start - EDGE, i ? Math.ceil((real[i - 1].end + start) / 2) : 0),
    Math.min(end + EDGE, i + 1 < real.length ? Math.floor((end + real[i + 1].start) / 2) : loud.length),
  ]);
}

// `loud` is how loud each frame is, `spoken` whether the detector heard speech in it (null when there is no detector), `turns`
// who spoke when, as heard live: [{ id, start, end, speaker }] in frames. `most` is the
// longest piece in seconds. Answers [{ parts: [[first, last]], speaker, from }], where `from`
// holds the ids of the live turns that the piece covers.
export function plan({ loud, spoken, turns = [], most }) {
  const longest = frames(most);
  const named = turns.filter(({ speaker }) => speaker).sort((a, b) => a.start - b.start);
  // Where one voice gives way to another.
  const changes = [];
  named.forEach((turn, i) => {
    const before = named[i - 1];
    if (!before || before.speaker === turn.speaker) return;
    const from = Math.min(before.end, turn.start);
    const to = Math.max(before.end, turn.start);
    changes.push(quietest(loud, Math.max(0, from - 5), Math.min(loud.length, Math.min(to, from + PAUSE) + 5)));
  });
  const pieces = [];
  for (const [first, end] of stretches(spoken, loud)) {
    const inside = changes.filter((at) => at > first && at < end);
    let start = first;
    for (const stop of [...inside, end]) {
      while (stop - start > longest) {
        const at = quietest(loud, start + Math.floor(longest * 0.6), start + longest);
        pieces.push({ parts: [[start, at]] });
        start = at;
      }
      if (stop > start) pieces.push({ parts: [[start, stop]] });
      start = stop;
    }
  }
  const covers = ([start, end], turn) => Math.min(end, turn.end) - Math.max(start, turn.start);
  for (const piece of pieces) {
    const votes = new Map();
    for (const turn of named) {
      const shared = covers(piece.parts[0], turn);
      if (shared > 0) votes.set(turn.speaker, (votes.get(turn.speaker) ?? 0) + shared);
    }
    piece.speaker = [...votes].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "";
  }
  // Short stretches by the same voice, close together, are heard better together.
  const joined = [];
  const long = (piece) => piece.parts.reduce((sum, [start, end]) => sum + end - start, 0);
  for (const piece of pieces) {
    const before = joined.at(-1);
    if (before && before.speaker === piece.speaker
      && piece.parts[0][0] - before.parts.at(-1)[1] <= NEW_LINE
      && long(before) + long(piece) <= longest) before.parts.push(...piece.parts);
    else joined.push(piece);
  }
  for (const piece of joined) piece.from = [];
  for (const turn of turns) {
    let best = null;
    let most = 0;
    for (const piece of joined) {
      const shared = piece.parts.reduce((sum, part) => sum + Math.max(0, covers(part, turn)), 0);
      if (shared > most) { most = shared; best = piece; }
    }
    best?.from.push(turn.id);
  }
  return joined;
}
