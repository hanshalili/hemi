// What Hemi remembers about the person who uses it: short facts such as "Runs a bike shop".
//
// They are in this browser's own storage and nowhere else. The person sees them all under "Memory",
// and can change them, delete them or switch remembering off. What fits goes along with a question
// in the chat and with the words a prompt is written from.
//
// Hemi's AI only proposes a fact. This file decides: what the person typed about themselves is
// kept, and the page shows it with an "Undo". Everything else is asked about first, because words
// from a recording or from a pasted text can be someone else's.
import { bestFirst, mainWords } from "./match.js";
import { authorize } from "./tools.js";

export const MEMORY = "hemi.memory";
export const MOST_FACTS = 300;
export const LONGEST_FACT = 200; // characters
const ALONG = 1000; // characters of facts that go along with a question

// Never kept, whoever asks: whoever opens this browser could read it.
const SECRET = [
  /passwor[dt]|passphrase|contraseñ|mot de passe|wachtwoord|\bsenha\b|парол|密码|密碼|パスワード|비밀번호/iu,
  /\b(?:pin|cvv|cvc|ssn|id|passport|licen[cs]e|ausweis|pasaporte|passeport|dni)\b.{0,16}?\d{3}/iu,
  /\b\d{3}-\d{2}-\d{4}\b/, // a social security number
  /\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){3,7}(?: ?[A-Z0-9]{1,3})?\b/, // a bank account
  /(?=[\w-]*\d)(?=[\w-]*[a-z])(?=[\w-]*[A-Z])[\w-]{20,}/, // a key for a program
];
// The last digit of a card number follows from the others, which tells it from other long numbers.
const isCard = (digits) => digits.length >= 13 && digits.length <= 19
  && [...digits].reverse().reduce((sum, digit, at) => sum + (at % 2 ? [0, 2, 4, 6, 8, 1, 3, 5, 7, 9][digit] : Number(digit)), 0) % 10 === 0;
const isSecret = (text) => SECRET.some((sign) => sign.test(text)) || (text.match(/\d(?:[ -]?\d){12,18}/g) ?? []).some((run) => isCard(run.replace(/\D/g, "")));

// Health, faith, politics, love, money and trouble with the law: kept only when the person asks Hemi
// to remember it. The list is short. The AI is told the same, in every language.
const PRIVATE = /\b(?:diagnos|disease|illness|cancer|diabet|hiv\b|aids\b|depress|anxiety|bipolar|adhd|autis|therap|medicat|pregnan|miscarr|abort|disab|addict|alcoholi|rehab|religio|church|mosque|synagogue|temple\b|christian|catholic|muslim|islam|jewish|hindu|buddhis|atheis|votes?\b|republican|democrat|politic|socialis|gay\b|lesbian|bisexual|transgender|queer|sexual|salary|earns?\b|income|debts?\b|bankrup|undocumented|immigra|asylum|ethnic|convict|arrest|prison|divorc)/i;
const ASKED = /\b(?:remember|memori[sz]e|don['’]?t forget|keep in mind|merke? dir|vergiss nicht|denk dran|recuerda|no olvides|retiens|souviens|n['’]oublie pas|ricorda|non dimenticare|lembre|lembra|não (?:se )?esque|onthoud|vergeet niet|pamiętaj|zapamiętaj|hatırla|unutma)|запомни|не забудь|запам['’]ятай|记住|記住|記得|覚えて|기억해|تذكر|याद रख/iu;

// What someone wants to make is the idea of the chat, which is saved as a session, and what is only for
// today is soon wrong. Both are kept only when the person asks for it. "Wants to open a café" is
// known by its verb, so that "Wants short answers" stays, also in German, Spanish, Portuguese, French
// and Italian.
const WISH = [
  /^(?:wants? to (?!be called)|(?:would like|hopes?|plans?|intends?|is trying) to\b|is (?:planning|thinking (?:of|about))\b|feels?\b)/i,
  /^[Mm]öchte\b(?!.*\bgenannt\b).*\s\p{Ll}+n$/u, /^(?:quiere|quisiera|quer|veut|voudrait|vuole|vorrebbe) (?!(?:ser|être|essere)\b)\p{L}+re?(?!\p{L})/iu,
];
// "Interested in sourdough" is what an AI makes of a question about it.
const INTEREST = /(?<!\p{L})(?:interest|int[eé]ress|interes|curious|curio[sz]|neugierig)/iu;
// A question that does not speak of the person, such as "Can you search the web?", tells nothing about
// them. Only in English: other languages can do without a word for "I".
const ASKS = /^(?:can|could|would|will|do|does|did|are|is|who|what|when|where|why|how|which)\b(?!.*\b(?:i|my|me|mine|we|our|us)\b)/is;
const FOR_NOW = /\b(?:today|tonight|tomorrow|right now|at the moment|this (?:morning|afternoon|evening|week|weekend)|heute|hoy|oggi|hoje|aujourd['’]hui)\b/i;

const LONG = 600; // characters. What is longer was most likely pasted.
const READ = 4000; // characters of a recording that are looked through for facts

const tidy = (text) => (typeof text === "string" ? text : "").replace(/[<>]/g, " ").replace(/\s+/g, " ").trim().replace(/\.$/, "").slice(0, LONGEST_FACT).trim();
const alike = (text) => mainWords(text).sort().join(" ") || text.toLowerCase();

function read(raw) {
  let saved;
  try { saved = JSON.parse(raw ?? "null"); } catch { saved = null; }
  const ids = new Set();
  const facts = (Array.isArray(saved?.facts) ? saved.facts : []).filter((one) => {
    if (typeof one?.id !== "string" || ids.has(one.id) || !tidy(one.text) || typeof one.at !== "string" || Number.isNaN(Date.parse(one.at))) return false;
    ids.add(one.id);
    return true;
  });
  return { on: saved?.on !== false, facts: facts.slice(0, MOST_FACTS).map(({ id, text, at, from }) => ({ id, text: tidy(text), at, from: typeof from === "string" ? from : null })) };
}

const NOT_SAVED = "That could not be saved. This browser's storage is full or closed.";
const NO_SECRETS = "Hemi does not keep passwords, card numbers or ID numbers.";

export class Memory {
  // `storage` is the browser's localStorage, or null where the browser does not allow it.
  constructor(storage) {
    this.storage = storage;
    this.on = true;
    this.facts = []; // the oldest first: { id, text, at, from }, `from` being the session it came from
    this.sync();
  }

  get available() { return Boolean(this.storage); }

  // Takes over what is in storage, which another open tab may have changed.
  sync() {
    try {
      if (this.storage) Object.assign(this, read(this.storage.getItem(MEMORY)));
    } catch {
      this.storage = null;
    }
  }

  // Makes one change to what is saved now, and saves that. Answers whether it is on the device.
  #write(change) {
    if (!this.storage) return false;
    this.sync();
    const before = { on: this.on, facts: [...this.facts] };
    change();
    try {
      this.storage.setItem(MEMORY, JSON.stringify({ version: 1, on: this.on, facts: this.facts }));
      return true;
    } catch {
      Object.assign(this, before);
      return false;
    }
  }

  knows(text, except = null) {
    const wanted = alike(tidy(text));
    return this.facts.some((fact) => fact.id !== except && alike(fact.text) === wanted);
  }

  #problem(text, except) {
    if (!text) return "Write something for Hemi to remember.";
    if (isSecret(text)) return NO_SECRETS;
    return this.knows(text, except) ? "Hemi knows that already." : "";
  }

  // Both answer { fact }, or { problem } with words to show the person.
  add(words, { from = null, at = new Date() } = {}) {
    const text = tidy(words);
    const problem = this.#problem(text) || (this.facts.length >= MOST_FACTS ? `Memory is full, with ${MOST_FACTS} things in it. Delete some that are no longer true.` : "");
    if (problem) return { problem };
    const fact = { id: crypto.randomUUID(), text, at: at.toISOString(), from };
    return this.#write(() => this.facts.push(fact)) ? { fact } : { problem: NOT_SAVED };
  }
  change(id, words) {
    const text = tidy(words);
    const problem = this.#problem(text, id);
    if (problem) return { problem };
    const saved = this.#write(() => { this.facts = this.facts.map((fact) => (fact.id === id ? { ...fact, text } : fact)); });
    return saved ? { fact: this.facts.find((fact) => fact.id === id) } : { problem: NOT_SAVED };
  }

  // Answers what `putBack` needs, or null when there was nothing to take out.
  remove(id) {
    const place = this.facts.findIndex((fact) => fact.id === id);
    if (place < 0) return null;
    const fact = this.facts[place];
    this.#write(() => { this.facts = this.facts.filter((one) => one.id !== id); });
    return { fact, place };
  }
  putBack({ fact, place }) {
    if (!this.facts.some(({ id }) => id === fact.id)) this.#write(() => this.facts.splice(place, 0, fact));
  }

  clear() { this.#write(() => { this.facts = []; }); }
  turn(on) { this.#write(() => { this.on = on; }); }
}

// Whether at least half of what a fact says is in these words.
function isIn(fact, words) {
  const said = new Set(mainWords(words));
  const wanted = mainWords(fact);
  return wanted.length > 0 && wanted.filter((word) => said.has(word)).length >= wanted.length / 2;
}

// What to do with a fact that Hemi's AI proposes: "keep", "ask" the person first, or "no". Where the
// fact comes from decides: `origin` is as in `authorize`, and `words` are the words behind it.
// - "owner_request": everything the person typed in this chat, the newest message last. What a
//   recording that the chat is about says is not in it and never counts.
// - "hemi_suggestion": what was said in a recording with one voice. It is most likely the person's
//   own, and Hemi only asks. It never asks about what is private.
// - "overheard": what several people said. Nothing comes of it.
export function decide(memory, text, { origin, words }) {
  const fact = tidy(text);
  if (authorize("remember", origin) !== "run" || !memory.on || !memory.available || !fact || isSecret(fact) || memory.knows(fact)) return "no";
  if (origin !== "owner_request") return isIn(fact, words.join(" ")) && !PRIVATE.test(fact) ? "ask" : "no";
  const last = (words.at(-1) ?? "").trim();
  const asked = ASKED.test(last);
  if (!asked && (ASKS.test(last) || [FOR_NOW, ...WISH].some((sign) => sign.test(fact)))) return "no";
  if (INTEREST.test(fact) && !INTEREST.test(words.join(" "))) return "no";
  if (isIn(fact, words.filter((one) => one.length <= LONG).join(" "))) return PRIVATE.test(fact) && !asked ? "ask" : "keep";
  return asked || isIn(fact, words.join(" ")) ? "ask" : "no";
}

// Carries out what an answer proposes: { kept, asks, gone, problem }, being the new facts, the texts
// that the person is asked about first, what was forgotten, in a form that can be put back, and why
// something could not be kept. `forget` holds facts, `source` is as in `decide`, and its `from` is the
// session the words are in.
export function learn(memory, { remember, forget }, source) {
  // Only the person's own message can take something out. Nobody else's words can.
  const mine = source.origin === "owner_request" && authorize("forget", source.origin) === "run";
  const stays = new Set(remember.map((text) => alike(tidy(text))));
  const gone = memory.on && mine ? forget.filter(({ text }) => !stays.has(alike(text))).map(({ id }) => memory.remove(id)).filter(Boolean) : [];
  const done = { kept: [], asks: [], gone, problem: "" };
  for (const text of remember) {
    const what = decide(memory, text, source);
    if (what === "ask") done.asks.push(tidy(text));
    if (what === "no" && mine && memory.on && isSecret(text)) done.problem = NO_SECRETS;
    if (what !== "keep") continue;
    const { fact, problem } = memory.add(text, { from: source.from });
    if (fact) done.kept.push(fact);
    else done.problem = problem;
  }
  return done;
}

// What the person tells about themselves in a recording, as Hemi's AI finds it (cloud/about.js). Only the
// beginning of a long one is sent. It answers a list of texts for `learn`, and an empty one when the AI
// could not be asked: nobody waits for this, so nothing is said about it.
export async function toldIn(turns, ask = fetch) {
  let left = READ;
  const begins = turns.map(({ text }) => text.trim()).filter((text) => text && (left -= text.length) >= 0);
  try {
    const response = await ask("/api/about", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ turns: begins.map((text) => ({ text })) }) });
    const { about } = response.ok ? await response.json() : {};
    return Array.isArray(about) ? about.filter((fact) => typeof fact === "string" && fact) : [];
  } catch {
    return [];
  }
}

// The facts that go along with a question: all of them while they fit, and otherwise the ones that
// share words with it, then the newest.
export function forQuestion(memory, question, most = ALONG) {
  if (!memory.on) return [];
  const { facts } = memory;
  const order = bestFirst(facts.map(({ text }) => text), question).sort((a, b) => b.score - a.score || b.at - a.at);
  const taken = new Set();
  let left = most;
  for (const { at } of order) {
    left -= facts[at].text.length;
    if (left < 0) break;
    taken.add(at);
  }
  return facts.filter((_, at) => taken.has(at));
}
