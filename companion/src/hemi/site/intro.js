import { Library } from "./library.js";

// "Your Hemi": numbers counted from conversations this visitor chose to keep in this browser.
// Reading only. Nothing is written and no request is made. Counted again each time the page is
// shown, because Home can come back from memory after a conversation was kept in the app.
const glance = document.querySelector("#yours");
function recount() {
  let storage = null;
  try { storage = window.localStorage; } catch { storage = null; }
  const library = new Library(storage);
  const kept = library.kept;
  const people = new Set();
  let words = 0;
  let minutes = 0;
  for (const conversation of kept) {
    const last = conversation.turns[conversation.turns.length - 1];
    minutes += Math.max(0, Date.parse(last.at) - Date.parse(conversation.startedAt)) / 60000;
    for (const turn of conversation.turns) {
      words += turn.text.split(/\s+/).filter(Boolean).length;
      if (turn.speaker) people.add(turn.speaker.toLowerCase());
    }
  }
  const tell = (name, value) => {
    const place = glance.querySelector(`[data-stat="${name}"]`);
    if (place) place.textContent = value;
  };
  const count = (value) => Math.round(value).toLocaleString();
  tell("conversations", count(kept.length));
  tell("minutes", count(minutes));
  tell("words", count(words));
  tell("people", count(people.size));
  tell("status", kept.length
    ? "These numbers come from conversations you chose to keep in this browser."
    : library.keeping
      ? "Keeping is on, and no conversation has been kept in this browser yet."
      : "Nothing is kept in this browser yet. Turn on keeping in the app and your numbers appear here.");
}
if (glance) {
  recount();
  window.addEventListener("pageshow", recount);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) recount(); });
}

// Shows one accessory feature at a time while the visitor scrolls through the features section.
// Without this script, or with reduced motion, the section is a plain list.
const section = document.querySelector(".scrolly");
const still = matchMedia("(prefers-reduced-motion: reduce)").matches;

if (section && !still) {
  const steps = [...section.querySelectorAll(".step")];
  const tabs = [...section.querySelectorAll(".step-tabs button")];
  let shown = -1;

  const travel = () => section.offsetHeight - innerHeight;

  const show = (index) => {
    if (index === shown) return;
    shown = index;
    section.dataset.step = String(index);
    steps.forEach((step, i) => step.classList.toggle("is-on", i === index));
    tabs.forEach((tab, i) => {
      tab.classList.toggle("is-on", i === index);
      tab.setAttribute("aria-pressed", String(i === index));
    });
  };

  const follow = () => {
    const done = -section.getBoundingClientRect().top / Math.max(1, travel());
    show(Math.min(steps.length - 1, Math.max(0, Math.floor(done * steps.length))));
  };

  tabs.forEach((tab, i) => {
    tab.addEventListener("click", () => {
      const top = section.offsetTop + ((i + 0.5) / steps.length) * travel();
      scrollTo({ top, behavior: "smooth" });
    });
  });

  section.classList.add("is-live");
  addEventListener("scroll", follow, { passive: true });
  addEventListener("resize", follow);
  follow();
}
