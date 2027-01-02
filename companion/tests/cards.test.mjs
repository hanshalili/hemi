// What the page does with an event, a reminder or a message that Hemi prepared: the words for its
// day, the file and the links that open the person's own calendar and mail, and the rule on what
// Hemi may do. Run by tests/test_cards.py, or with `node --test`.
import assert from "node:assert/strict";
import test from "node:test";
import { authorize, calendarFile, calendarsFor, changeCard, deviceOf, endOf, fileNameOf, googleLink, messageLinks, readCard, toolFor, whenOf } from "../src/hemi/site/tools.js";

process.env.TZ = "America/Los_Angeles";
const NOW = new Date(2027, 0, 2, 14, 7); // a Saturday
const event = (more = {}) => readCard({ kind: "event", title: "Call with Ana", day: "2027-01-05", time: "15:00", minutes: 30, every: "", ...more });
const reminder = (more = {}) => readCard({ kind: "reminder", title: "Call mom", day: "2027-01-03", time: "18:00", minutes: 15, every: "", ...more });
const message = (more = {}) => readCard({ kind: "message", way: "email", to: "Ana", address: "ana@example.com", subject: "Our call", text: "Hi Ana,\n\ncan we talk at 3 & bring Tom?\n\nSam", ...more });
const words = (card) => whenOf(card, NOW, "en-US");
const lines = (card) => calendarFile(card, NOW).replaceAll("\r\n ", "").split("\r\n");

const IPHONE = { userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1", platform: "iPhone", maxTouchPoints: 5 };
const IPHONE_CHROME = { ...IPHONE, userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/143.0 Mobile/15E148 Safari/604.1" };
const IPHONE_INSIDE = { ...IPHONE, userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 400.0" };
const IPAD = { ...IPHONE, userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15", platform: "MacIntel" };
const MAC = { userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36", platform: "MacIntel", maxTouchPoints: 0 };
const ANDROID = { userAgent: "Mozilla/5.0 (Linux; Android 16; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36", platform: "Linux armv81", maxTouchPoints: 5 };
const WINDOWS = { userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36", platform: "Win32", maxTouchPoints: 0 };

test("what someone near the microphone asks for is refused, and what others get to see needs a press", () => {
  for (const tool of ["remember", "forget", "lookBack", "prepare", "handOver"]) assert.equal(authorize(tool, "overheard"), "refuse", tool);
  for (const tool of ["remember", "forget", "lookBack", "prepare"]) assert.equal(authorize(tool, "owner_request"), "run", tool);
  assert.equal(authorize("handOver", "owner_request"), "ask");
  assert.equal(authorize("handOver", "hemi_suggestion"), "ask");
  assert.equal(authorize("something new", "owner_request"), "refuse");
});

test("a card is read as data: what does not fit its shape is left out", () => {
  assert.deepEqual(event(), { kind: "event", title: "Call with Ana", day: "2027-01-05", time: "15:00", minutes: 30, every: "" });
  assert.deepEqual(event({ every: "week", on: ["tue", "thu"], step: 2, last: "2027-03-30" }), { kind: "event", title: "Call with Ana", day: "2027-01-05", time: "15:00", minutes: 30, every: "week", step: 2, on: ["tue", "thu"], last: "2027-03-30" });
  for (const wrong of [{ title: "" }, { title: 7 }, { day: "2027-02-30" }, { day: "soon" }, { kind: "purchase" }]) assert.equal(event(wrong), null, JSON.stringify(wrong));
  assert.deepEqual([event({ time: "99:00" }).time, event({ time: "" }).minutes, event({ minutes: -4 }).minutes], ["", 0, 60]);
  assert.deepEqual(event({ every: "hour", on: ["tue"], step: 1 }), event());
  assert.equal(event({ last: "2026-01-01" }).last, undefined);
  assert.equal(event({ kind: "event", title: "a <b>" }).title, "a b");
  assert.deepEqual(message(), { kind: "message", way: "email", to: "Ana", address: "ana@example.com", subject: "Our call", text: "Hi Ana,\n\ncan we talk at 3 & bring Tom?\n\nSam" });
  assert.equal(message({ text: " " }), null);
  assert.equal(message({ address: "javascript:alert(1)" }).address, "");
  assert.equal(message({ way: "text", address: "+14155550100" }).address, "+14155550100");
  assert.equal(message({ way: "text", address: "ana@example.com" }).address, "");
  assert.equal(readCard(null), null);
});

test("the day is said so that a mistake is easy to see", () => {
  assert.deepEqual(words(event()), { day: "Tuesday, January 5", time: "3:00 – 3:30 PM", again: "" });
  assert.deepEqual(words(reminder()), { day: "Tomorrow, January 3", time: "6:00 PM", again: "" });
  assert.equal(words(event({ day: "2027-01-02", time: "20:00" })).day, "Today, January 2");
  assert.equal(words(event({ day: "2028-01-05" })).day, "Wednesday, January 5, 2028");
  assert.deepEqual(words(event({ time: "", day: "2027-02-20", last: "2027-02-27" })), { day: "Saturday, February 20 to Saturday, February 27", time: "All day", again: "" });
  assert.equal(words(event({ time: "23:30", minutes: 60 })).time, "11:30 PM – 12:30 AM");
});

test("how something comes back is said in words", () => {
  const again = (more) => words(event(more)).again;
  assert.equal(again({ every: "week" }), "Every Tuesday");
  assert.equal(again({ every: "week", step: 2 }), "Every 2 weeks on Tuesday");
  assert.equal(again({ every: "week", on: ["tue", "thu"] }), "Every Tuesday and Thursday");
  assert.equal(again({ every: "week", on: ["mon", "tue", "thu"] }), "Every Monday, Tuesday and Thursday");
  assert.equal(again({ every: "day" }), "Every day");
  assert.equal(again({ every: "weekday" }), "Every weekday");
  assert.equal(again({ every: "month" }), "Every month on the 5th");
  assert.equal(again({ every: "month", day: "2027-01-21" }), "Every month on the 21st");
  assert.equal(again({ every: "month", day: "2027-01-12" }), "Every month on the 12th");
  assert.equal(again({ every: "month", step: 3, day: "2027-01-22" }), "Every 3 months on the 22nd");
  assert.equal(again({ every: "year" }), "Every year on January 5");
  assert.equal(again({ every: "week", last: "2027-03-30" }), "Every Tuesday until March 30");
});

test("the calendar file holds the event, in the person's own time, with an alert", () => {
  const all = lines(event());
  assert.equal(all[0], "BEGIN:VCALENDAR");
  assert.equal(all.at(-2), "END:VCALENDAR");
  for (const line of ["VERSION:2.0", "METHOD:PUBLISH", "SUMMARY:Call with Ana", "DTSTART:20270105T230000Z", "DTEND:20270105T233000Z", "DTSTAMP:20270102T220700Z", "BEGIN:VALARM", "ACTION:DISPLAY", "TRIGGER:-PT30M"]) assert.ok(all.includes(line), line);
  assert.ok(all.some((line) => /^UID:[\w-]{36}$/.test(line)));
  assert.ok(!all.some((line) => line.startsWith("RRULE")));
  assert.ok(lines(reminder()).includes("TRIGGER:PT0S"), "a reminder comes at its time");
});

test("what comes back keeps its hour when the clocks change, and what takes days has no hour", () => {
  const weekly = lines(event({ every: "week", on: ["tue", "thu"], step: 2, last: "2027-03-30" }));
  for (const line of ["DTSTART:20270105T150000", "DTEND:20270105T153000", "RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=TU,TH;UNTIL=20270330T235959"]) assert.ok(weekly.includes(line), line);
  assert.ok(lines(event({ every: "weekday" })).includes("RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR"));
  assert.ok(lines(event({ every: "month" })).includes("RRULE:FREQ=MONTHLY"));
  const trip = lines(event({ time: "", day: "2027-02-20", last: "2027-02-27" }));
  for (const line of ["DTSTART;VALUE=DATE:20270220", "DTEND;VALUE=DATE:20270228", "TRIGGER:PT9H"]) assert.ok(trip.includes(line), line);
  const birthday = lines(event({ time: "", every: "year", last: "2030-01-05" }));
  for (const line of ["DTSTART;VALUE=DATE:20270105", "DTEND;VALUE=DATE:20270106", "RRULE:FREQ=YEARLY;UNTIL=20300105"]) assert.ok(birthday.includes(line), line);
});

test("a title cannot break the calendar file, and no line of it is too long", () => {
  const nasty = event({ title: "Tea; milk, sugar\\ and “Grüße” 🎉 for everybody in the whole street and all of their neighbours" });
  const text = calendarFile(nasty, NOW);
  for (const line of text.split("\r\n")) assert.ok(Buffer.byteLength(line) <= 75, line);
  assert.ok(text.replaceAll("\r\n ", "").includes("SUMMARY:Tea\\; milk\\, sugar\\\\ and “Grüße” 🎉 for everybody in the whole street and all of their neighbours\r\n"));
  assert.equal(calendarFile(event({ title: "One\r\nATTENDEE:x" }), NOW).includes("\r\nATTENDEE"), false);
  assert.equal(fileNameOf(event()), "call-with-ana.ics");
  assert.equal(fileNameOf(event({ title: "会议" })), "event.ics");
});

test("the Google link holds the same, and says in which time zone", () => {
  const read = (card) => Object.fromEntries(new URL(googleLink(card, "Europe/Brussels")).searchParams);
  assert.ok(googleLink(event(), "Europe/Brussels").startsWith("https://calendar.google.com/calendar/render?"));
  assert.deepEqual(read(event()), { action: "TEMPLATE", text: "Call with Ana", dates: "20270105T150000/20270105T153000", ctz: "Europe/Brussels" });
  assert.deepEqual(read(event({ time: "", day: "2027-02-20", last: "2027-02-27" })), { action: "TEMPLATE", text: "Call with Ana", dates: "20270220/20270228" });
  assert.equal(read(event({ every: "week", on: ["tue", "thu"] })).recur, "RRULE:FREQ=WEEKLY;BYDAY=TU,TH");
  assert.equal(read(event({ every: "week", last: "2027-03-30" })).recur, "RRULE:FREQ=WEEKLY;BYDAY=TU;UNTIL=20270331T065959Z");
});

test("the browsers that erase a site's storage after a week are known", () => {
  for (const one of [IPHONE, IPHONE_CHROME, IPHONE_INSIDE, IPAD]) assert.equal(deviceOf(one).forgets, true, one.userAgent);
  assert.equal(deviceOf({ ...IPAD, maxTouchPoints: 0 }).forgets, true); // Safari on a Mac
  for (const one of [MAC, ANDROID, WINDOWS, {}]) assert.equal(deviceOf(one).forgets, false);
});

test("the calendar that works on this device comes first, and the one used last before it", () => {
  const order = (who, used) => calendarsFor(deviceOf(who), used).map(({ id }) => id);
  for (const who of [IPHONE, IPAD, MAC]) assert.deepEqual(order(who), ["file", "google"]);
  for (const who of [ANDROID, WINDOWS]) assert.deepEqual(order(who), ["google", "file"]);
  assert.deepEqual(order(IPHONE, "google"), ["google", "file"]);
  // These open no calendar file at all.
  for (const who of [IPHONE_CHROME, IPHONE_INSIDE]) assert.deepEqual(order(who, "file"), ["google"]);
  assert.match(calendarsFor(deviceOf(IPHONE))[0].label, /Apple/);
  assert.doesNotMatch(calendarsFor(deviceOf(WINDOWS))[1].label, /Apple/);
});

test("once it is open, the person is told what is left to do, and never that it is done", () => {
  const after = (who, id, kind) => calendarsFor(deviceOf(who), id, kind)[0].after;
  assert.equal(after(IPHONE, "file"), "Press Add there to finish.");
  for (const who of [MAC, WINDOWS, ANDROID]) assert.equal(after(who, "file"), "Open the file to finish.");
  assert.equal(after(IPHONE, "google"), "Press Save there to finish.");
  // Its link cannot say when to remind.
  assert.equal(after(WINDOWS, "google", "reminder"), "Press Save there to finish. Google reminds you as it does for your other events.");
  const send = (card, who) => messageLinks(card, deviceOf(who))[0].after;
  assert.equal(send(message(), IPHONE), "Press Send there when it is right.");
  assert.equal(send(message({ text: "word ".repeat(500) }), IPHONE), "It is too long to fill in by itself. It is copied, so paste it there.");
});

test("a message opens in the person's own app with the words in it, where there is one", () => {
  const links = (card, who) => Object.fromEntries(messageLinks(card, deviceOf(who)).map(({ id, href, filled }) => [id, { href, filled }]));
  const mail = links(message(), IPHONE);
  assert.deepEqual(Object.keys(mail), ["mail"], "the Gmail link opens no message on a phone");
  assert.equal(mail.mail.href, "mailto:ana@example.com?subject=Our%20call&body=Hi%20Ana%2C%0D%0A%0D%0Acan%20we%20talk%20at%203%20%26%20bring%20Tom%3F%0D%0A%0D%0ASam");
  assert.equal(mail.mail.filled, true);
  const desk = links(message(), WINDOWS);
  assert.deepEqual(Object.keys(desk), ["gmail", "mail"]);
  const gmail = new URL(desk.gmail.href);
  assert.equal(gmail.origin + gmail.pathname, "https://mail.google.com/mail/u/0/");
  assert.deepEqual(Object.fromEntries(gmail.searchParams), { to: "ana@example.com", su: "Our call", body: message().text, tf: "cm" });
  assert.deepEqual(messageLinks(message(), deviceOf(MAC), "mail").map(({ id }) => id), ["mail", "gmail"]);
  const text = message({ way: "text", address: "+14155550100", text: "Late & sorry" });
  assert.equal(links(text, IPHONE).messages.href, "sms:+14155550100&body=Late%20%26%20sorry");
  assert.equal(links(text, ANDROID).messages.href, "sms:+14155550100?body=Late%20%26%20sorry");
  assert.deepEqual(links(text, WINDOWS), {}, "a PC has no such app");
  // A long one would be cut off on its way, so it goes without its words.
  const long = links(message({ text: "word ".repeat(500) }), IPHONE);
  assert.deepEqual(long.mail, { href: "mailto:ana@example.com?subject=Our%20call", filled: false });
});

test("the end is counted from the length, over midnight too", () => {
  assert.equal(endOf(event()), "15:30");
  assert.equal(endOf(event({ time: "23:30", minutes: 90 })), "01:00");
  assert.equal(endOf(event({ time: "" })), "");
});

test("the person can change everything about an event before it goes to the calendar", () => {
  const fields = { title: "Call with Ana", day: "2027-01-05", allDay: false, from: "15:00", to: "15:30", last: "", again: "" };
  const change = (card, more) => changeCard(card, { ...fields, ...more });
  assert.deepEqual(change(event(), {}), event());
  assert.deepEqual(change(event(), { title: "Call", day: "2027-01-06", from: "16:00", to: "17:00" }), event({ title: "Call", day: "2027-01-06", time: "16:00", minutes: 60 }));
  assert.equal(change(event(), { from: "23:00", to: "01:00" }).minutes, 120, "over midnight");
  assert.equal(change(event(), { to: "" }).minutes, 30, "without an end it lasts as long as before");
  assert.deepEqual(change(event(), { allDay: true, last: "2027-01-07" }), event({ time: "", last: "2027-01-07" }));
  assert.equal(change(event(), { title: " " }), null);
  assert.equal(change(event(), { day: "" }), null);
  assert.equal(change(event(), { from: "" }).time, "", "without a time it takes the whole day");
  assert.equal(change(event(), { again: "month" }).every, "month");
});

test("how something comes back stays as it is until the person chooses something else", () => {
  const yoga = event({ every: "week", on: ["tue", "thu"], last: "2027-03-30" });
  const fields = { title: "Yoga", day: "2027-01-05", allDay: false, from: "18:00", to: "19:00", last: "", again: "same" };
  assert.deepEqual(changeCard(yoga, fields), { ...yoga, title: "Yoga", time: "18:00", minutes: 60 });
  // It begins on one of its own days.
  assert.equal(changeCard(yoga, { ...fields, day: "2027-01-06" }).day, "2027-01-07");
  assert.deepEqual(changeCard(yoga, { ...fields, again: "week" }), event({ title: "Yoga", time: "18:00", minutes: 60, every: "week" }));
  assert.equal(changeCard(reminder(), { title: "Call mom", day: "2027-01-03", allDay: false, from: "", to: "", last: "", again: "" }).time, "09:00", "a reminder always has a time");
});

test("the same event opened twice is one event for the calendar", () => {
  const id = (card, name) => /UID:([\w-]+)/.exec(calendarFile(card, NOW, name))[1];
  assert.equal(id(event(), "m1-0"), id(event(), "m1-0"));
  assert.notEqual(id(event(), "m1-0"), id(event({ time: "16:00" }), "m1-0"));
  assert.match(id(event(), "m1-0"), /^m1-0-/);
});

test("a next step gets the tool that fits it, and most get none", () => {
  const fits = (text, ...locales) => toolFor(text, locales);
  for (const text of ["Call mom tomorrow", "Finish the landing page by Friday", "Take the bins out tonight", "Meet Ben at 3 pm", "Be at the hall at 15:30", "Decide on the bus pass before the thirtieth", "Book the cabin for the 16th", "Send the form to the nursery before midnight", "Visit the school in May", "Pay the invoice next week"]) assert.equal(fits(text), "calendar", text);
  for (const text of ["Email Ben a quote", "Text Hanne that you can come on Friday", "Ask Tom to help with the page", "Tell the others about the new date", "Write to Mrs Adeyemi about the boiler", "Write a short thank you note to Bea", "Send an email to the council", "Let Ana know the price", "Reply to the landlord", "Invite the neighbours for Saturday"]) assert.equal(fits(text), "message", text);
  for (const text of ["Buy green paint", "Add an email field to the form", "Tell the story about the wrong Newport", "Make it 3.80 instead", "Order two sensors", "See whether it may rain", "Ask for two quotes online", "Write the first page of the story", "Send the form to the nursery", "Move the sofa to the second floor"]) assert.equal(fits(text), "", text);
});

test("days are known in the person's own language too", () => {
  assert.equal(toolFor("Ruf am Dienstag den Zahnarzt an", ["de-DE"]), "calendar");
  assert.equal(toolFor("Llamar al dentista mañana", ["es-ES", "en"]), "calendar");
  assert.equal(toolFor("明天给妈妈打电话", ["zh-CN"]), "calendar");
  assert.equal(toolFor("Ruf den Zahnarzt an", ["de-DE"]), "");
  // A browser that names no language, or an odd one, still knows English.
  assert.equal(toolFor("Call mom tomorrow", []), "calendar");
  assert.equal(toolFor("Call mom tomorrow", ["x-odd_one"]), "calendar");
});
