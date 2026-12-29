// Keeps the voices Hemi knows, in this browser and nowhere else.
//
// A voiceprint is a description of how one person sounds. It is biometric data, so it is made
// only after that person agreed, it never leaves this device, and deleting the person deletes
// it. It is not kept with conversations and never goes into localStorage.
//
// The records are encrypted with a key that this browser holds and will not hand to scripts.
// That stops other programs from reading them out of the browser's files. It does not stop
// someone who can open this site in this browser profile, so say that to people who ask.
const DATABASE = "hemi-voices";

function open() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore("key");
      request.result.createObjectStore("people", { keyPath: "id" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function done(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function key(database) {
  const kept = await done(database.transaction("key").objectStore("key").get("main"));
  if (kept) return kept;
  const made = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  // `add` fails if another tab made a key first. Then use theirs.
  await done(database.transaction("key", "readwrite").objectStore("key").add(made, "main")).catch(() => null);
  return done(database.transaction("key").objectStore("key").get("main"));
}

// Everyone Hemi knows: [{ id, name, agreedAt, model, vector }].
export async function people() {
  const database = await open();
  try {
    const secret = await key(database);
    const records = await done(database.transaction("people").objectStore("people").getAll());
    const known = [];
    for (const record of records) {
      const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: record.iv }, secret, record.sealed);
      const { name, vector } = JSON.parse(new TextDecoder().decode(plain));
      known.push({ id: record.id, agreedAt: record.agreedAt, model: record.model, name, vector: Float32Array.from(vector) });
    }
    return known.sort((a, b) => a.agreedAt.localeCompare(b.agreedAt));
  } finally {
    database.close();
  }
}

// Call this only after the person themselves said yes. `model` is the voice model that made
// the vector, because descriptions from different models cannot be compared.
export async function add({ name, vector, model }) {
  const database = await open();
  try {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const plain = new TextEncoder().encode(JSON.stringify({ name, vector: Array.from(vector) }));
    const sealed = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await key(database), plain);
    const record = { id: crypto.randomUUID(), agreedAt: new Date().toISOString(), model, iv, sealed };
    await done(database.transaction("people", "readwrite").objectStore("people").add(record));
    return record.id;
  } finally {
    database.close();
  }
}

export async function remove(id) {
  const database = await open();
  try {
    await done(database.transaction("people", "readwrite").objectStore("people").delete(id));
  } finally {
    database.close();
  }
}
