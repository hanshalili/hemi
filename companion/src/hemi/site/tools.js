// What Hemi can do for the person on this page, and the rule on whether it may.
//
// Hemi's AI proposes an event, a reminder or a message (cloud/tools.js checks it), and the page shows
// it as a card (cards.js). Nothing is added or sent from here. A press opens the person's own
// calendar or mail with the words filled in, and they save or send it there. Words to search the web
// for are a card too, and leave only when its button is pressed. This file holds what needs no page:
// the rule, a card as data, the words for its day, and the file and links to open.

// The same rule as `authorize` in actions.py, and a test holds the two together. What the person
// typed or pressed is their own request. Everything a microphone heard is not.
const EFFECT = {
  remember: "private", // a fact, kept in this browser, with a way back
  forget: "private",
  lookBack: "private", // a search in the person's own sessions
  prepare: "private", // a card, or a question whether to remember something
  handOver: "outward", // into another app, where others may see it
  searchWeb: "outward", // words that go to a search service
};
export function authorize(tool, origin) {
  const effect = EFFECT[tool];
  if (!effect || !["owner_request", "hemi_suggestion"].includes(origin)) return "refuse";
  return effect === "outward" ? "ask" : "run";
}

const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
export const EVERY = { day: "DAILY", weekday: "WEEKLY", week: "WEEKLY", month: "MONTHLY", year: "YEARLY" };
const LONGEST_MESSAGE = 5000; // characters

// Days and times are kept as the person says them, "2027-01-05" and "15:00", and are theirs: what
// they mean in another time zone is worked out only for a calendar.
const moment = (day, time = "") => new Date(...day.split("-").map((part, at) => Number(part) - (at === 1 ? 1 : 0)), ...(time ? time.split(":").map(Number) : [0, 0]));
const two = (number) => String(number).padStart(2, "0");
const dayOf = (date) => `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
const later = (day, by) => { const date = moment(day); date.setDate(date.getDate() + by); return dayOf(date); };
const isDay = (text) => /^\d{4}-\d{2}-\d{2}$/.test(text) && dayOf(moment(text)) === text;
const isTime = (text) => /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(text);
const minutesOf = (time) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
export const today = (now = new Date()) => dayOf(now);
export const timeNow = (now = new Date()) => `${two(now.getHours())}:${two(now.getMinutes())}`;
const end = (card) => { const date = moment(card.day, card.time); date.setMinutes(date.getMinutes() + card.minutes); return date; };
export const endOf = (card) => (card.time ? timeNow(end(card)) : "");

const line = (value, most) => (typeof value === "string" ? value : "").replace(/[<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, most);

// A card from the server, from storage or from its own fields, as data. What does not fit is left
// out, and null means that there is no card in it.
export function readCard(raw) {
  if (raw?.kind === "message") {
    const text = (typeof raw.text === "string" ? raw.text : "").trim().slice(0, LONGEST_MESSAGE);
    if (!text) return null;
    const way = raw.way === "text" ? "text" : "email";
    const address = line(raw.address, 120);
    const fits = way === "email" ? /^[\w.+-]+@[\w-]+(?:\.[\w-]+)+$/ : /^\+?\d{5,16}$/;
    return { kind: "message", way, to: line(raw.to, 60), address: fits.test(address) ? address : "", subject: line(raw.subject, 120), text, ...(raw.check === true ? { check: true } : {}) };
  }
  if (!["event", "reminder"].includes(raw?.kind)) return null;
  const title = line(raw.title, 120);
  if (!title || !isDay(raw.day)) return null;
  const time = isTime(raw.time) ? raw.time : "";
  const minutes = !time ? 0 : Number.isInteger(raw.minutes) && raw.minutes > 0 && raw.minutes <= 1440 ? raw.minutes : 60;
  const every = Object.hasOwn(EVERY, raw.every) ? raw.every : "";
  const on = every === "week" && Array.isArray(raw.on) ? DAYS.filter((day) => raw.on.includes(day)) : [];
  return {
    kind: raw.kind, title, day: raw.day, time, minutes, every,
    ...(every && Number.isInteger(raw.step) && raw.step > 1 && raw.step < 100 ? { step: raw.step } : {}),
    ...(on.length > 1 ? { on } : {}),
    ...(isDay(raw.last) && raw.last > raw.day ? { last: raw.last } : {}),
  };
}

// The card after the person changed its fields: { title, day, allDay, from, to, last, again }, as a form
// gives them. `again` is "same" when how it comes back was not touched. Null when a day or a name is
// missing.
export function changeCard(card, { title, day, allDay, from, to, last, again }) {
  const time = allDay ? "" : from || (card.kind === "reminder" ? "09:00" : "");
  const length = isTime(from) && isTime(to) ? (minutesOf(to) - minutesOf(from) + 1440) % 1440 : 0;
  const same = again === "same" ? { every: card.every, step: card.step, on: card.on, last: card.last } : { every: again, last: allDay ? last : "" };
  const made = readCard({ kind: card.kind, title, day, time, minutes: card.kind === "reminder" ? card.minutes : length || card.minutes, ...same });
  // What comes back on named days begins on one of them.
  while (made?.on && !made.on.includes(DAYS[moment(made.day).getDay()])) made.day = later(made.day, 1);
  return made;
}

const and = (words) => (words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`);
const nth = (number) => `${number}${number % 100 > 10 && number % 100 < 14 ? "th" : ["th", "st", "nd", "rd"][number % 10] ?? "th"}`;
const weekdaysOf = (card) => card.on ?? [DAYS[moment(card.day).getDay()]];

const THIN = /[\u2009\u202f\u00a0]/g; // spaces that browsers put into a time
// When it is, in words: { day, time, again }. "Tomorrow" shows at once whether Hemi understood it.
export function whenOf(card, now = new Date(), locale = undefined) {
  const tell = (day, options) => new Intl.DateTimeFormat(locale, { day: "numeric", month: "long", ...(day.slice(0, 4) === today(now).slice(0, 4) ? {} : { year: "numeric" }), ...options }).format(moment(day));
  const near = { [today(now)]: "Today", [later(today(now), 1)]: "Tomorrow" }[card.day];
  const lasts = card.last && !card.every;
  const clock = new Intl.DateTimeFormat(locale, { hour: "numeric", minute: "2-digit" });
  const day = near && !lasts ? `${near}, ${tell(card.day)}` : tell(card.day, { weekday: "long" });
  const on = and(weekdaysOf(card).map((name) => DAY_NAMES[DAYS.indexOf(name)]));
  const every = (unit) => (card.step ? `Every ${card.step} ${unit}s` : `Every ${unit}`);
  const again = {
    "": "", day: every("day"), weekday: "Every weekday", week: card.step ? `${every("week")} on ${on}` : `Every ${on}`,
    month: `${every("month")} on the ${nth(moment(card.day).getDate())}`, year: `${every("year")} on ${tell(card.day, { year: undefined })}`,
  }[card.every];
  const span = () => clock.formatRange(moment(card.day, card.time), end(card));
  // Over midnight a range names both days, which the day above already does.
  const time = !card.time ? "All day" : card.kind === "reminder" ? clock.format(moment(card.day, card.time))
    : dayOf(end(card)) === card.day ? span() : `${clock.format(moment(card.day, card.time))} – ${clock.format(end(card))}`;
  return { day: lasts ? `${day} to ${tell(card.last, { weekday: "long" })}` : day, time: time.replace(THIN, " "), again: again && card.last ? `${again} until ${tell(card.last)}` : again };
}

// Searching the web

export const LONGEST_SEARCH = 200; // characters, as in cloud/tools.js
const MOST_PAGES = 3; // with one answer

// A search that Hemi offers, from the server or from storage: { words, done, full }. `done` says that
// it was made, and `full` is the day on which none was left. Null when there are no words in it.
export function readSearch(raw) {
  const words = line(raw?.words, LONGEST_SEARCH);
  return words ? { words, ...(raw.done === true ? { done: true } : {}), ...(typeof raw.full === "string" && isDay(raw.full) ? { full: raw.full } : {}) } : null;
}
// Hemi's searches are counted from midnight to midnight UTC.
export const dayOfCount = (now = new Date()) => now.toISOString().slice(0, 10);
export const searchesLeft = ({ full }, now = new Date()) => full !== dayOfCount(now);

// The pages that an answer came from: [{ title, url, site }]. Only a web address becomes a link, and
// the site beside it is the one that it leads to, whatever else was said.
export const readPages = (raw) => (Array.isArray(raw) ? raw : []).flatMap((one) => {
  let link;
  try { link = new URL(one.url); } catch { return []; }
  if (!["https:", "http:"].includes(link.protocol)) return [];
  const site = link.hostname.replace(/^www\./, "");
  return [{ title: line(one.title, 120) || site, url: link.href, site }];
}).slice(0, MOST_PAGES);

// Whether a message is nothing but a yes. To "I can look that up" many people write one, and the words of
// the search stand right above it, so it counts like the press.
const YES = "yes|yeah|yep|yup|sure|ok(?:ay)?|alright|please(?: do)?|go (?:ahead|for it)|do (?:it|that)|search(?: (?:for )?(?:it|that)| the web)?|look (?:it|that) up|\u{1F44D}\\p{Emoji_Modifier}?|ja|klar|gerne|oui|s[ií]|sì|sim|claro";
const PLAIN_YES = new RegExp(`^(?:${YES})(?:[\\s,.!]+(?:${YES}|thanks|thank you|bitte|danke|merci|por favor|gracias|grazie))*[\\s.!]*$`, "iu");
export const saysYes = (text) => text.length <= 60 && PLAIN_YES.test(text.trim());

export const googleSearch = (words) => `https://www.google.com/search?${new URLSearchParams({ q: words })}`;

// The next steps of a talk

const ORDINAL = "(?:\\d{1,2}(?:st|nd|rd|th)|(?:twenty[- ]|thirty[- ])?(?:first|second|third|fourth|fifth|sixth|seventh|eighth|ninth)|tenth|eleventh|twelfth|(?:thir|four|fif|six|seven|eigh|nine)teenth|twentieth|thirtieth)";
const SOON = [
  /\b(?:tonight|noon|midnight|weekend|this (?:morning|afternoon|evening)|end of (?:the |this )?(?:day|week|month|year))\b/i,
  /\b\d{1,2}(?::\d{2})?\s?(?:[ap]m\b|[ap]\.m\.)|\b\d{1,2}:\d{2}\b/i,
  /\bat (?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)(?: thirty| o['’]clock)?(?=$|[.,;]| (?:on|in|to|with|for|and)\b)/i,
  new RegExp(`\\b(?:on|by|before|after|until|till|for|from) the ${ORDINAL}(?! (?:floor|time|page|version|person|row|step|draft|one|part|half|class|street)\\b)`, "i"),
];
const WRITES = /^(?:e-?mail|text|message|write (?:back )?to|reply to|ask (?!for\b|about\b|whether\b|if\b)|tell (?!(?:the|a|this|that) (?:story|joke)\b)|invite|thank|remind|let (?:\S+ ){1,3}know|(?:send|write|draft) .{0,40}\b(?:e-?mail|text|message|note|letter|invitation|card|reply)\b)/i;

// The names of days and months in one language, as patterns. A month counts only as it is written
// there, because "may" is a word of its own.
const UNSPACED = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Thai}\p{sc=Hangul}]/u;
const known = new Map();
function namesIn(locale) {
  if (known.has(locale)) return known.get(locale);
  const pattern = (names, flags) => new RegExp(names.map((name) => {
    const exact = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return UNSPACED.test(name) ? exact : `(?<![\\p{L}\\p{N}])${exact}(?![\\p{L}\\p{N}])`;
  }).join("|"), flags);
  let found = [];
  try {
    const [week, year, near] = [new Intl.DateTimeFormat(locale, { weekday: "long" }), new Intl.DateTimeFormat(locale, { month: "long" }), new Intl.RelativeTimeFormat(locale, { numeric: "auto" })];
    const close = [[0, "day"], [1, "day"], [2, "day"], [0, "week"], [1, "week"], [1, "month"], [1, "year"]].map(([by, unit]) => near.format(by, unit)).filter((name) => !/\d/.test(name));
    found = [
      pattern([...DAYS.map((_, at) => week.format(new Date(2027, 0, 3 + at))), ...close], "iu"),
      pattern(Array.from({ length: 12 }, (_, at) => year.format(new Date(2027, at, 1))), "u"),
    ];
  } catch { /* A browser can name a language that it does not know. */ }
  known.set(locale, found);
  return found;
}

// Which tool fits a next step: "message" when it is to write to someone, "calendar" when it names a
// day or a time, and "" for most. It decides only which button stands beside the step, and Hemi's AI
// reads the step in the chat once that is pressed. Days are known in English and in the browser's own
// languages, and messages in English.
export function toolFor(text, locales = globalThis.navigator?.languages ?? []) {
  if (WRITES.test(text)) return "message";
  return [...SOON, ...[...new Set(["en", ...locales])].flatMap(namesIn)].some((sign) => sign.test(text)) ? "calendar" : "";
}

// The person's calendar

const plain = (day) => day.replaceAll("-", "");
const local = (date) => `${plain(dayOf(date))}T${two(date.getHours())}${two(date.getMinutes())}00`;
const inUtc = (date) => date.toISOString().replace(/[-:]|\.\d+/g, "");

// How it comes back, as calendars write it. `until` is the last moment in the form the rest has.
function rule(card, until) {
  if (!card.every) return "";
  const on = card.every === "weekday" ? DAYS.slice(1, 6) : card.every === "week" ? weekdaysOf(card) : [];
  return [`RRULE:FREQ=${EVERY[card.every]}`, ...(card.step ? [`INTERVAL=${card.step}`] : []), ...(on.length ? [`BYDAY=${on.map((day) => day.slice(0, 2).toUpperCase())}`] : []),
    ...(card.last ? [`UNTIL=${until}`] : [])].join(";");
}
const lastMoment = (card) => { const date = moment(card.last, "23:59"); date.setSeconds(59); return date; };
// The day after the last one: a calendar counts up to it.
const dayAfter = (card) => later(card.every ? card.day : card.last ?? card.day, 1);

// A line of at most 75 bytes, as the format asks. What is longer goes on in the next line.
function folded(text) {
  const size = (part) => new TextEncoder().encode(part).length;
  const rows = [""];
  for (const letter of text) {
    if (size(rows.at(-1)) + size(letter) > 74) rows.push("");
    rows[rows.length - 1] += letter;
  }
  return rows.join("\r\n ");
}
const safe = (text) => text.replace(/[\\;,]/g, "\\$&").replace(/\s+/g, " ");

// The event as a calendar file (RFC 5545). One moment is written in UTC. What comes back is written
// in no time zone, so that it stays at the same hour when the clocks change. `id` is the card's own
// name, so that a calendar knows it again when it is opened twice.
export function calendarFile(card, now = new Date(), id = "") {
  const from = moment(card.day, card.time);
  const times = !card.time ? [`DTSTART;VALUE=DATE:${plain(card.day)}`, `DTEND;VALUE=DATE:${plain(dayAfter(card))}`]
    : [["DTSTART", from], ["DTEND", end(card)]].map(([name, date]) => `${name}:${card.every ? local(date) : inUtc(date)}`);
  const again = rule(card, card.time && card.last ? local(lastMoment(card)).replace(/00$/, "59") : plain(card.last ?? ""));
  // At the moment of a reminder, half an hour before an event, and at nine for a whole day.
  const alert = card.kind === "reminder" ? "PT0S" : card.time ? "-PT30M" : "PT9H";
  return `${[
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Hemi//hemi.computer//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH",
    "BEGIN:VEVENT", `UID:${id ? `${id}-${plain(card.day)}${card.time.replace(":", "")}` : crypto.randomUUID()}`, `DTSTAMP:${inUtc(now)}`, ...times, ...(again ? [again] : []), `SUMMARY:${safe(card.title)}`,
    "BEGIN:VALARM", "ACTION:DISPLAY", `DESCRIPTION:${safe(card.title)}`, `TRIGGER:${alert}`, "END:VALARM",
    "END:VEVENT", "END:VCALENDAR",
  ].map(folded).join("\r\n")}\r\n`;
}
export const fileNameOf = (card) => `${card.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || card.kind}.ics`;

// Google Calendar's own form with the event filled in. It cannot carry an alert.
export function googleLink(card, zone = Intl.DateTimeFormat().resolvedOptions().timeZone) {
  const link = new URL("https://calendar.google.com/calendar/render");
  const again = rule(card, card.last && (card.time ? inUtc(lastMoment(card)) : plain(card.last)));
  const fields = {
    action: "TEMPLATE", text: card.title,
    dates: card.time ? `${local(moment(card.day, card.time))}/${local(end(card))}` : `${plain(card.day)}/${plain(dayAfter(card))}`,
    ...(card.time && zone ? { ctz: zone } : {}), ...(again ? { recur: again } : {}),
  };
  for (const [name, value] of Object.entries(fields)) link.searchParams.set(name, value);
  return link.href;
}

// Which device and browser this is, as far as it matters here. An iPad says that it is a Mac. On an
// iPhone only Safari hands a calendar file on (`files`): not Chrome, and not a page that another app
// opened inside itself.
export function deviceOf({ userAgent = "", platform = "", maxTouchPoints = 0 } = {}) {
  const phone = /iPhone|iPad|iPod/.test(userAgent) || (/Mac/.test(platform) && maxTouchPoints > 1);
  const mac = !phone && /Mac/.test(platform);
  const android = /Android/.test(userAgent);
  return { apple: phone || mac, phone: phone || android, android, files: !phone || (/Safari\//.test(userAgent) && !/CriOS|FxiOS|EdgiOS|OPiOS|OPT\/|GSA\/|DuckDuckGo/.test(userAgent)) };
}

// What works here, the one used last before the others. `after` is what is left for the person to do
// once it is open.
const inOrder = (all, used) => [...all].sort((a, b) => Number(b.id === used) - Number(a.id === used));
export function calendarsFor(device, used = "", kind = "event") {
  const google = { id: "google", label: "Add to Google Calendar", short: "Google Calendar", after: `Press Save there to finish.${kind === "reminder" ? " Google reminds you as it does for your other events." : ""}` };
  const names = device.apple ? { label: "Add to Apple Calendar", short: "Apple Calendar" } : { label: "Save a calendar file", short: "Calendar file" };
  const file = { id: "file", ...names, after: device.apple && device.phone ? "Press Add there to finish." : "Open the file to finish." };
  return inOrder(!device.files ? [google] : device.apple ? [file, google] : [google, file], used);
}

// A mail program may cut off a longer link (2,000 letters are common). Google's page takes more.
const LONGEST = { mail: 1900, gmail: 8000, messages: 1900 };
const encoded = (text) => encodeURIComponent((text.toWellFormed?.() ?? text).replace(/\r?\n/g, "\r\n"));
// The apps that can open the message with its words in the box: [{ id, label, href, filled, after }].
// `filled` is false when it was too long for that, and the person pastes it.
export function messageLinks(card, device, used = "") {
  const pack = (id, label, start, body) => {
    const filled = start.length + body.length <= LONGEST[id];
    return { id, label, href: filled ? start + body : start, filled, after: filled ? "Press Send there when it is right." : "It is too long to fill in by itself. It is copied, so paste it there." };
  };
  if (card.way === "text") {
    if (!device.apple && !device.android) return [];
    // An iPhone wants the words after "&", and Android after "?".
    return [pack("messages", "Open in Messages", `sms:${card.address}`, `${device.android ? "?" : "&"}body=${encoded(card.text)}`)];
  }
  const mail = pack("mail", device.apple ? "Open in Mail" : "Open in mail app", `mailto:${card.address}?subject=${encoded(card.subject)}`, `&body=${encoded(card.text)}`);
  // On a phone this link opens Gmail's inbox and no message.
  if (device.phone) return [mail];
  const fields = new URLSearchParams({ to: card.address, su: card.subject, tf: "cm" });
  const gmail = pack("gmail", "Open in Gmail", `https://mail.google.com/mail/u/0/?${fields}`, `&${new URLSearchParams({ body: card.text })}`);
  return inOrder(device.apple ? [mail, gmail] : [gmail, mail], used);
}
