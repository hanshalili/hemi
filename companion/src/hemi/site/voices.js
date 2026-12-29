// The Voices dialog: who Hemi can recognise, adding a person and deleting one.
//
// A person is added only when they are here and say yes themselves. Their sample is turned
// into a voice description in this browser. The sound is then dropped, and the description is
// kept on this device by voiceprints.js. Nothing here is sent anywhere.
import { listening, voiceprint } from "./browser.js";
import { add, people, remove } from "./voiceprints.js";

const SAMPLE_SECONDS = 20;
const READ_THIS =
  "Hemi listens when a group talks, and it only wants to know who is speaking. So I am reading " +
  "this out loud in my normal voice, at my normal speed, the way I would talk to a friend across " +
  "the table. When the bar is full, Hemi keeps a description of how I sound, and not the sound.";

const style = document.createElement("link");
style.rel = "stylesheet";
style.href = new URL("voices.css", import.meta.url);
document.head.append(style);

const dialog = document.createElement("dialog");
dialog.className = "ask-everyone voices";
dialog.setAttribute("aria-labelledby", "voices-title");
dialog.innerHTML = `
  <form method="dialog">
    <h2 id="voices-title">Voices Hemi knows</h2>
    <p>Hemi can put a name on what someone says once it has heard a sample of their voice. It keeps a description of each voice on this device only. The sample itself is not kept, and nothing is uploaded.</p>
    <ul class="voices-list" id="voices-list"></ul>
    <p class="voices-none" id="voices-none">Hemi knows nobody yet, so every speaker is "Someone".</p>

    <fieldset class="voices-add" id="voices-add">
      <legend>Add a person</legend>
      <label class="visually-hidden" for="voices-name">Their name</label>
      <input class="field" id="voices-name" type="text" maxlength="40" placeholder="Their name" autocomplete="off">
      <label class="check"><input type="checkbox" id="voices-agreed"> <span>They are here, and they said yes to Hemi keeping a description of their voice on this device</span></label>
      <p class="voices-read" id="voices-read" hidden></p>
      <progress id="voices-progress" max="${SAMPLE_SECONDS}" value="0" hidden></progress>
      <p class="voices-note" id="voices-note" role="status"></p>
      <button class="button button-main" id="voices-record" type="button" disabled>Record their voice</button>
    </fieldset>

    <div class="dialog-actions">
      <button class="button" value="done" type="submit">Done</button>
    </div>
  </form>`;
document.body.append(dialog);

const $ = (id) => dialog.querySelector(`#${id}`);
const list = $("voices-list");
const name = $("voices-name");
const agreed = $("voices-agreed");
const record = $("voices-record");
const note = $("voices-note");
const progress = $("voices-progress");
const read = $("voices-read");
read.textContent = `Please read this aloud: “${READ_THIS}”`;

let known = [];
let recording = null; // { stop } while a sample is being taken

async function draw() {
  known = await people();
  list.replaceChildren(...known.map((person) => {
    const item = document.createElement("li");
    const who = document.createElement("span");
    who.textContent = person.name;
    const since = document.createElement("small");
    since.textContent = `agreed ${new Date(person.agreedAt).toLocaleDateString()}`;
    const forget = document.createElement("button");
    forget.type = "button";
    forget.className = "button button-small";
    forget.textContent = "Delete";
    forget.setAttribute("aria-label", `Delete ${person.name}'s voice`);
    forget.addEventListener("click", async () => {
      await remove(person.id);
      note.textContent = `Hemi no longer knows ${person.name}'s voice.`;
      await draw();
    });
    item.append(who, since, forget);
    return item;
  }));
  $("voices-none").hidden = known.length > 0;
}

function ready() {
  record.disabled = Boolean(recording) ? false : !(name.value.trim() && agreed.checked);
}
name.addEventListener("input", ready);
agreed.addEventListener("change", ready);

// Records up to 20 seconds with the same microphone settings Hemi listens with.
async function sample() {
  const microphone = await navigator.mediaDevices.getUserMedia({
    audio: { channelCount: 1, echoCancellation: false, noiseSuppression: true, autoGainControl: true },
  });
  const audio = new AudioContext({ sampleRate: 16000 });
  const pieces = [];
  let finish;
  const finished = new Promise((resolve) => { finish = resolve; });
  try {
    await audio.audioWorklet.addModule(new URL("capture.js", import.meta.url));
    const capture = new AudioWorkletNode(audio, "hemi-capture");
    capture.port.onmessage = ({ data }) => {
      pieces.push(data);
      const seconds = (pieces.length * data.length) / 16000;
      progress.value = seconds;
      if (seconds >= SAMPLE_SECONDS) finish(true);
    };
    audio.createMediaStreamSource(microphone).connect(capture);
    recording = { stop: () => finish(false) };
    const whole = await finished;
    if (!whole) return null;
    const samples = new Float32Array(pieces.reduce((length, piece) => length + piece.length, 0));
    let at = 0;
    for (const piece of pieces) { samples.set(piece, at); at += piece.length; }
    return samples;
  } finally {
    recording = null;
    microphone.getTracks().forEach((track) => track.stop());
    audio.close();
  }
}

function recordingLooks(on) {
  read.hidden = !on;
  progress.hidden = !on;
  progress.value = 0;
  name.disabled = on;
  agreed.disabled = on;
  record.textContent = on ? "Cancel" : "Record their voice";
  record.classList.toggle("button-main", !on);
}

record.addEventListener("click", async () => {
  if (recording) return recording.stop();
  const person = name.value.trim();
  if (known.some((other) => other.name.toLowerCase() === person.toLowerCase())) {
    note.textContent = `Hemi already knows a ${person}. Use a different name, or delete that voice first.`;
    return;
  }
  if (listening()) {
    note.textContent = "Stop listening first. Hemi takes a voice sample only when it is not listening to the room.";
    return;
  }
  note.textContent = "Only this person should speak, somewhere quiet.";
  recordingLooks(true);
  let samples;
  try {
    samples = await sample();
  } catch {
    note.textContent = "Hemi could not use the microphone. Allow it in your browser's address bar, then try again.";
    return recordingLooks(false);
  }
  recordingLooks(false);
  if (!samples) { note.textContent = "Cancelled. Nothing was kept."; return ready(); }

  record.disabled = true;
  note.textContent = "Learning this voice. The first time, Hemi downloads its voice model (29 MB).";
  const answer = await voiceprint(samples);
  if (answer.vector) {
    await add({ name: person, vector: answer.vector, model: answer.model });
    note.textContent = `Hemi knows ${person}'s voice now. The recording was not kept.`;
    name.value = "";
    agreed.checked = false;
    await draw();
  } else if (answer.problem === "quiet") {
    note.textContent = "Hemi heard too little speech. Move closer and read the whole text aloud. Nothing was kept.";
  } else if (answer.problem === "known") {
    note.textContent = `That sounds like ${answer.name}, whom Hemi already knows. Nothing was kept.`;
  } else {
    note.textContent = "Hemi could not learn this voice. Check the internet and try again. Nothing was kept.";
  }
  ready();
});

dialog.addEventListener("close", () => recording?.stop());

export async function open() {
  note.textContent = "";
  await draw();
  ready();
  dialog.showModal();
}
