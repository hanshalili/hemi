// Hemi's sounds: a short, soft, liquid chime when a mode turns on and a quieter one when it
// turns off. They are made here from plain tones, so there is no sound file to load and
// nothing copied from anyone else's chime. Each note is a drop: it starts a little flat,
// slides up into tune in a blink, and rings out softly.
//
// "listen" rises two notes. "talk", for conversation mode, is the same shape with a third
// note on top, so the two are told apart by ear. "off" falls back down.
export const CHIMES = {
  listen: [[523.25, 0], [783.99, 0.11]],
  talk: [[523.25, 0], [659.25, 0.1], [987.77, 0.2]],
  off: [[783.99, 0], [523.25, 0.11]],
};
const LOUDNESS = { listen: 0.16, talk: 0.16, off: 0.1 };
export const CHIME_SECONDS = 0.9;

// Draws one chime into any audio context, starting at `at` seconds. Kept apart from playing
// so the same notes can be written to a file to listen to.
export function drawChime(context, kind, at = 0) {
  const out = context.createGain();
  out.gain.value = LOUDNESS[kind];
  // Rounds off the top of the sound, which is what makes it soft.
  const soften = context.createBiquadFilter();
  soften.type = "lowpass";
  soften.frequency.value = 2600;
  out.connect(soften).connect(context.destination);
  for (const [pitch, after] of CHIMES[kind]) {
    const start = at + after;
    for (const [times, share] of [[1, 1], [2, 0.18]]) {
      const tone = context.createOscillator();
      tone.type = "sine";
      tone.frequency.setValueAtTime(pitch * times * 0.82, start);
      tone.frequency.exponentialRampToValueAtTime(pitch * times, start + 0.045);
      const shape = context.createGain();
      shape.gain.setValueAtTime(0.0001, start);
      shape.gain.exponentialRampToValueAtTime(share, start + 0.018);
      shape.gain.exponentialRampToValueAtTime(0.0001, start + 0.55);
      tone.connect(shape).connect(out);
      tone.start(start);
      tone.stop(start + 0.6);
    }
  }
}

let context = null;
// Browsers only let a page make sound after a tap. Call this from the tap that starts
// listening, so the chime can play a moment later when listening really begins. Safari also allows
// it while the microphone is open (https://bugs.webkit.org/show_bug.cgi?id=180680). Answers whether
// there will be sound, after a second at most, because a browser that says no never answers.
export async function unlockChimes() {
  try {
    context ??= new (window.AudioContext ?? window.webkitAudioContext)();
    if (context.state === "running") return true;
    await Promise.race([context.resume(), new Promise((go) => setTimeout(go, 1000))]);
    return context.state === "running";
  } catch {
    return false; // No sound on this device. Hemi works the same without it.
  }
}
export function chime(kind) {
  if (!context || context.state !== "running") return;
  drawChime(context, kind, context.currentTime + 0.02);
}
