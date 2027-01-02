// Draws what Hemi prepared, under its answer: an event or a reminder for the person's calendar, a
// message to send, or words to search the web for. tools.js has the rule on what may happen, the words
// for a day and the links.
//
// Hemi adds and sends nothing. A card is the question that `authorize` asks for: it shows exactly
// what would go out, and everything in it can be changed there. A press on one of its links is the
// answer. It opens the person's own calendar, mail or Messages with that filled in, and the person
// saves or sends it there. A search is made for the words as they stand on its card at the press.
import { LENS, PEN, element, icon, press, tool } from "./draw.js";
import { worked } from "./feel.js";
import { startsAgain } from "./tidy.js";
import { LONGEST_SEARCH, authorize, calendarFile, calendarsFor, changeCard, deviceOf, endOf, fileNameOf, googleLink, googleSearch, messageLinks, searchesLeft, whenOf } from "./tools.js";

const device = deviceOf(globalThis.navigator);
const NAMES = { file: device.apple ? "Apple Calendar" : "a calendar file", google: "Google Calendar", mail: "your mail app", gmail: "Gmail", messages: "Messages" };
const AGAIN = { "": "Never", day: "Every day", weekday: "Every weekday", week: "Every week", month: "Every month", year: "Every year" };

const note = (text = "") => {
  const line = element("p", "work-note", text);
  line.setAttribute("role", "status");
  return line;
};
const openedIn = (card) => (card.opened ? `Opened in ${NAMES[card.opened]}.` : "");

// A real link, because an iPhone hands a calendar file on only when the person presses one.
function link(way, at, label, fill) {
  const open = element("a", `button button-small${at ? "" : " button-main"}`, label);
  open.rel = "noopener";
  Object.assign(open, fill);
  return open;
}

// A box for words that is always as tall as they are. Answers a function for when they have changed.
function growing(box) {
  const fit = () => {
    box.style.height = "";
    box.style.height = `${box.scrollHeight + box.offsetHeight - box.clientHeight}px`;
  };
  // Its height is known once it stands on the page, and changes with the width.
  let wide = 0;
  new ResizeObserver(() => {
    if (box.offsetWidth === wide) return;
    wide = box.offsetWidth;
    fit();
  }).observe(box);
  return fit;
}

// The fields of `card` become those of `made`, in the same object that is saved with the chat.
function turnInto(card, made) {
  for (const name of Object.keys(card)) delete card[name];
  Object.assign(card, made);
}

// One card. `id` names it for a calendar, `origin` says who asked for it (as in `authorize`), `used`
// holds the calendar and the mail the person used last, `use` remembers another, and `save` keeps
// the card as it is now.
export function drawCard(card, options) {
  const box = element("section", `prepared is-${card.kind}`);
  box.setAttribute("aria-label", { event: "Event", reminder: "Reminder", message: "Message" }[card.kind]);
  if (card.kind === "message") drawMessage(box, card, options);
  else drawEvent(box, card, options);
  return box;
}

// For a calendar

function drawEvent(box, card, options, focus = false) {
  const when = whenOf(card);
  const [year, month, day] = card.day.split("-").map(Number);
  const tile = element("div", "day-tile");
  tile.setAttribute("aria-hidden", "true");
  tile.append(element("small", "", new Intl.DateTimeFormat(undefined, { weekday: "short" }).format(new Date(year, month - 1, day))), element("b", "", day));
  const words = element("div", "prepared-words");
  words.append(
    ...(card.kind === "reminder" ? [element("small", "", "Reminder")] : []),
    element("b", "", card.title), ...[when.day, when.time, when.again].filter(Boolean).map((text) => element("span", "", text)),
  );
  const change = tool("Change", PEN, () => drawFields(box, card, options));
  const top = element("div", "prepared-top");
  top.append(tile, words, change);

  const done = note(openedIn(card));
  const actions = element("div", "card-actions");
  if (authorize("handOver", options.origin) === "ask") {
    actions.append(...calendarsFor(device, options.used.calendar, card.kind).map((way, at) => {
      const file = () => calendarFile(card, new Date(), options.id);
      const open = link(way, at, at ? way.short : way.label, way.id === "google" ? { href: googleLink(card), target: "_blank" } : {
        // Android opens no calendar from a file that only this page holds. The file is small, so it
        // may stay: a calendar reads it once more when the person presses Add.
        href: device.android ? `data:text/calendar;charset=utf-8,${encodeURIComponent(file())}` : URL.createObjectURL(new Blob([file()], { type: "text/calendar;charset=utf-8" })),
        download: fileNameOf(card), type: "text/calendar", target: "_self",
      });
      open.addEventListener("click", () => {
        card.opened = way.id;
        options.use("calendar", way.id);
        options.save();
        done.textContent = way.after;
      });
      return open;
    }));
  }
  box.replaceChildren(top, actions, done);
  if (focus) change.focus();
}

const field = (name, type, value, more = {}) => {
  const row = element("label", "prepared-field");
  const input = Object.assign(element("input", "field"), { type, value, ...more });
  row.append(element("span", "", name), input);
  return { row, input };
};

function drawFields(box, card, options) {
  const event = card.kind === "event";
  const form = element("form", "prepared-form");
  const title = field("What", "text", card.title, { required: true, maxLength: 120 });
  const day = field("Day", "date", card.day, { required: true });
  const allDay = element("label", "check");
  const whole = Object.assign(element("input"), { type: "checkbox", checked: !card.time });
  allDay.append(whole, element("span", "", "All day"));
  const from = field(event ? "Starts" : "Time", "time", card.time);
  const to = field("Ends", "time", endOf(card));
  const last = field("Last day", "date", card.last ?? "");
  const again = element("label", "prepared-field");
  const pick = element("select", "field");
  // On named days, every second week or until a day: this list has no words for it, so it can stay.
  const special = Boolean(card.every && (card.on || card.step || card.last));
  pick.append(...(special ? [new Option(whenOf(card).again, "same")] : []), ...Object.entries(AGAIN).map(([id, name]) => new Option(name, id)));
  pick.value = special ? "same" : card.every;
  again.append(element("span", "", "Repeats"), pick);
  const fit = () => {
    for (const { row } of [from, to]) row.hidden = event && whole.checked;
    last.row.hidden = !whole.checked || special;
  };
  whole.addEventListener("change", fit);

  const pair = (...rows) => {
    const both = element("div", "prepared-pair");
    both.append(...rows);
    return both;
  };
  const actions = element("div", "card-actions");
  const keep = element("button", "button button-small button-main", "Done");
  actions.append(keep, press("Cancel", () => drawEvent(box, card, options, true)));
  form.append(title.row, ...(event ? [pair(day.row, last.row), allDay, pair(from.row, to.row)] : [pair(day.row, from.row)]), again, actions);
  form.addEventListener("submit", (pressed) => {
    pressed.preventDefault();
    const made = changeCard(card, {
      title: title.input.value, day: day.input.value, allDay: event && whole.checked, from: from.input.value, to: event ? to.input.value : "",
      last: last.input.value, again: pick.value,
    });
    if (!made) return;
    turnInto(card, made);
    options.save();
    drawEvent(box, card, options, true);
  });
  fit();
  box.replaceChildren(form);
  // On a phone a box that is chosen brings up the keyboard, over the day and the time.
  (matchMedia("(hover: hover)").matches ? title.input : Object.assign(form, { tabIndex: -1 })).focus({ preventScroll: true });
  box.scrollIntoView({ block: "nearest" });
}

// To send

function drawMessage(box, card, options) {
  const email = card.way === "email";
  const top = element("div", "prepared-words");
  top.append(element("b", "", `${email ? "Email" : "Text"}${card.to ? ` to ${card.to}` : ""}`), ...(card.address ? [element("span", "", card.address)] : []));
  const subject = field("Subject", "text", card.subject, { maxLength: 120 });
  const words = Object.assign(element("textarea", "field"), { value: card.text, rows: 3 });
  words.setAttribute("aria-label", "Message");
  const look = element("p", "work-note");
  const done = note();

  const copy = press("Copy", async () => {
    done.textContent = await copied() ? "Copied. Paste it where you want to send it." : "This browser did not let Hemi copy. Select the words and copy them yourself.";
    if (done.textContent.startsWith("Copied")) worked(copy);
  });
  const copied = () => navigator.clipboard.writeText(card.text).then(() => true, () => false);
  const ways = authorize("handOver", options.origin) === "ask" ? messageLinks(card, device, options.used.mail) : [];
  const links = ways.map((way, at) => {
    const open = link(way, at, way.label, { href: way.href, ...(way.id === "gmail" ? { target: "_blank" } : {}) });
    open.addEventListener("click", () => {
      const now = messageLinks(card, device).find(({ id }) => id === way.id);
      if (!now.filled) copied();
      card.opened = way.id;
      if (email) options.use("mail", way.id);
      options.save();
      done.textContent = now.after;
    });
    return [way.id, open];
  });
  if (!links.length) copy.classList.add("button-main");
  const untouched = links.length ? "Nothing is sent until you press Send there." : "Nothing is sent from here.";
  done.textContent = openedIn(card) || untouched;
  // Any other app on a phone, such as WhatsApp.
  const share = device.phone && navigator.share ? [press("Share", () => navigator.share({ text: card.text }).catch(() => {}))] : [];
  const actions = element("div", "card-actions");
  actions.append(...links.map(([, open]) => open), copy, ...share);

  // What is in the boxes is what goes out.
  const fit = growing(words);
  const drawn = () => {
    fit();
    look.textContent = [/\[[^\]\n]{1,40}\]/.test(card.text) ? "Fill in what stands in [brackets]." : "", card.check ? "Check the numbers: one of them was not said." : ""].filter(Boolean).join(" ");
    look.hidden = !look.textContent;
    const now = new Map(messageLinks(card, device).map(({ id, href }) => [id, href]));
    for (const [id, open] of links) open.href = now.get(id);
  };
  const typed = () => {
    Object.assign(card, { subject: subject.input.value, text: words.value });
    delete card.check;
    delete card.opened;
    done.textContent = untouched;
    drawn();
  };
  for (const input of [subject.input, words]) {
    input.addEventListener("input", typed);
    input.addEventListener("change", options.save);
  }
  box.replaceChildren(top, ...(email ? [subject.row] : []), words, look, actions, done);
  drawn();
}

// To search the web for

const WHO_SEARCHES = "Linkup, the search service, gets only these words and keeps nothing.";
export const noneLeft = () => `Today's free searches are used up. They start again ${startsAgain()}.`;

// The search that Hemi offers in `web` (see `readSearch`). `busy` says that it is being made, `search`
// makes it, and `save` keeps the words as they are now. `web.problem` is why the last try did not work.
export function drawSearch(web, { origin, busy, save, search }) {
  if (busy || web.done) {
    const line = element("p", "looked");
    line.append(icon(LENS), element("span", "", `${busy ? "Searching" : "Searched"} the web for \u201c${web.words}\u201d`));
    return line;
  }
  const box = element("section", "prepared is-search");
  box.setAttribute("aria-label", "Web search");
  const top = element("div", "prepared-top");
  top.append(icon(LENS), element("b", "", "Search the web"));
  const words = Object.assign(element("textarea", "field"), { value: web.words, rows: 1, maxLength: LONGEST_SEARCH, enterKeyHint: "search" });
  words.setAttribute("aria-label", "Words to search for");
  const fit = growing(words);

  const left = searchesLeft(web);
  const may = authorize("searchWeb", origin) === "ask";
  const done = note(left ? web.problem || WHO_SEARCHES : noneLeft());
  const go = press("Search", search, "button button-small button-main");
  // The other way when this one does not work: free, and in a tab of the person's own.
  const google = link("google", left, "Search with Google", { target: "_blank", rel: "noopener noreferrer" });
  const actions = element("div", "card-actions");
  actions.append(...(may && left ? [go] : []), ...(may && (web.problem || !left) ? [google] : []));

  const drawn = () => {
    go.disabled = !web.words.trim();
    google.href = googleSearch(web.words);
  };
  words.addEventListener("input", () => {
    web.words = words.value;
    if (left) done.textContent = WHO_SEARCHES;
    fit();
    drawn();
  });
  words.addEventListener("change", save);
  words.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" || event.isComposing) return;
    event.preventDefault();
    if (may && left && !go.disabled) search();
  });
  box.append(top, words, actions, done);
  drawn();
  return box;
}
