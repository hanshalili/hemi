// Keeps the sound of the session in progress on this device until its words are written down.
//
// Hemi records first and writes afterwards, so a reload, a dead connection or a speech model
// that will not load costs nothing that was said. The sound goes into this browser's own
// database, in pieces of two seconds. It is deleted as soon as its words are on the page, when
// the person deletes it, or when Hemi is next opened after a day, whichever comes first. This file sends nothing.
export const RATE = 16000;
const PIECE = 2 * RATE;
const NAME = "hemi-recordings";
const A_DAY = 24 * 60 * 60 * 1000;

const answered = (request) => new Promise((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});
const settled = (work) => new Promise((resolve, reject) => {
  work.oncomplete = resolve;
  work.onerror = work.onabort = () => reject(work.error);
});

let opened = null;
function database() {
  opened ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(NAME, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore("talks", { keyPath: "id" });
      request.result.createObjectStore("pieces");
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  opened.catch(() => { opened = null; });
  return opened;
}
const all = (id) => IDBKeyRange.bound([id, 0], [id, Infinity]);

// The recording being made. `cloud` is whether the people were told that its sound goes to
// Cloudflare: a recording made without that is never sent there later.
// `paid` is the same for Grok at xAI, which writes the words down for the owner.
export class Recording {
  constructor(cloud, paid = false) {
    this.talk = { id: crypto.randomUUID(), startedAt: Date.now(), cloud, paid };
    // Pieces the browser would not store, such as in a private window or on a full device.
    // They are only in memory, so they do not survive a reload.
    this.spare = new Map();
    this.length = 0;
    this.filling = new Int16Array(PIECE);
    this.filled = 0;
    this.count = 0;
    this.writes = this.store((db) => {
      const work = db.transaction("talks", "readwrite");
      work.objectStore("talks").put(this.talk);
      return settled(work);
    }).catch(() => {});
    // Held for as long as this page is open, so another tab does not offer to finish it.
    this.hold();
  }

  // The person pressed the star: this moment matters. Kept with the recording, in seconds from
  // its start, so that a reload before the words are written down does not lose it.
  mark() {
    (this.talk.marks ??= []).push(this.seconds);
    this.store((db) => {
      const work = db.transaction("talks", "readwrite");
      work.objectStore("talks").put(this.talk);
      return settled(work);
    }).catch(() => {});
    return this.talk.marks.length;
  }

  get id() { return this.talk.id; }
  get seconds() { return this.length / RATE; }

  hold() {
    navigator.locks?.request(`${NAME}:${this.id}`, () => new Promise((resolve) => { this.release = resolve; })).catch(() => {});
  }

  async store(work) { return work(await database()); }

  add(samples) {
    this.length += samples.length;
    for (const sample of samples) {
      this.filling[this.filled] = Math.max(-1, Math.min(1, sample)) * 32767;
      this.filled += 1;
      if (this.filled === PIECE) this.write();
    }
  }

  write() {
    if (!this.filled) return;
    const sound = this.filling.slice(0, this.filled);
    const number = this.count;
    this.count += 1;
    this.filled = 0;
    const written = this.store((db) => {
      const work = db.transaction("pieces", "readwrite");
      work.objectStore("pieces").put(sound, [this.id, number]);
      return settled(work);
    }).catch(() => { this.spare.set(number, sound); });
    this.writes = Promise.all([this.writes, written]);
  }

  // Writes what is left and answers once everything is stored.
  async finish() {
    this.write();
    await this.writes;
  }
}

// The sound of a recording, piece by piece, in order.
export async function* pieces(id, spare = new Map()) {
  const db = await database().catch(() => null);
  for (let number = 0; ; number += 1) {
    const sound = spare.get(number)
      ?? (db ? await answered(db.transaction("pieces").objectStore("pieces").get([id, number])).catch(() => null) : null);
    if (!sound) return;
    yield sound;
  }
}

// The samples from `start` to `end` of a recording, as the speech models want them.
export async function sound(id, start, end, spare = new Map()) {
  const db = await database().catch(() => null);
  const samples = new Float32Array(end - start);
  for (let number = Math.floor(start / PIECE); number * PIECE < end; number += 1) {
    const piece = spare.get(number)
      ?? (db ? await answered(db.transaction("pieces").objectStore("pieces").get([id, number])) : null);
    if (!piece) break;
    const from = number * PIECE;
    for (let at = Math.max(start, from); at < Math.min(end, from + piece.length); at += 1) samples[at - start] = piece[at - from] / 32768;
  }
  return samples;
}

const MOST_TO_PLAY = 10 * 60 * RATE;
// The start of a recording as a sound file, up to ten minutes, to play on this page. It is
// only in memory. Quiet sound is made louder, so that it can be judged.
export async function playable(id, spare) {
  const parts = [];
  let length = 0;
  let peak = 0;
  for await (const piece of pieces(id, spare)) {
    parts.push(piece);
    length += piece.length;
    for (const sample of piece) peak = Math.max(peak, Math.abs(sample));
    if (length >= MOST_TO_PLAY) break;
  }
  if (!length) return null;
  const gain = Math.min(40, Math.max(1, 23000 / Math.max(1, peak)));
  const head = new DataView(new ArrayBuffer(44));
  const text = (at, word) => { for (let i = 0; i < word.length; i += 1) head.setUint8(at + i, word.charCodeAt(i)); };
  text(0, "RIFF"); head.setUint32(4, 36 + 2 * length, true); text(8, "WAVEfmt ");
  head.setUint32(16, 16, true); head.setUint16(20, 1, true); head.setUint16(22, 1, true);
  head.setUint32(24, RATE, true); head.setUint32(28, 2 * RATE, true); head.setUint16(32, 2, true);
  head.setUint16(34, 16, true); text(36, "data"); head.setUint32(40, 2 * length, true);
  const file = new Blob([head.buffer, ...parts.map((piece) => piece.map((sample) => gain * sample))], { type: "audio/wav" });
  return { file, peak: peak / 32768 };
}

export async function forget(id) {
  const db = await database().catch(() => null);
  if (!db) return;
  const work = db.transaction(["talks", "pieces"], "readwrite");
  work.objectStore("talks").delete(id);
  work.objectStore("pieces").delete(all(id));
  await settled(work);
}

// Recordings whose words were never written down, newest first: { id, startedAt, cloud, seconds }.
// One that is older than a day, or too short to hold a word, is deleted here.
export async function unfinished(now = Date.now()) {
  if (!globalThis.indexedDB) return [];
  // Do not make a database for someone who has never recorded.
  if (indexedDB.databases && !(await indexedDB.databases()).some(({ name }) => name === NAME)) return [];
  const db = await database().catch(() => null);
  if (!db) return [];
  const inUse = new Set((await navigator.locks?.query().catch(() => null))?.held.map(({ name }) => name) ?? []);
  const found = [];
  for (const talk of await answered(db.transaction("talks").objectStore("talks").getAll())) {
    if (inUse.has(`${NAME}:${talk.id}`)) continue;
    const count = await answered(db.transaction("pieces").objectStore("pieces").count(all(talk.id)));
    if (!count || now - talk.startedAt > A_DAY) await forget(talk.id);
    else found.push({ ...talk, seconds: (count * PIECE) / RATE });
  }
  return found.sort((a, b) => b.startedAt - a.startedAt);
}
