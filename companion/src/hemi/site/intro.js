import { film } from "./film.js";

const still = matchMedia("(prefers-reduced-motion: reduce)").matches;

// A pinned section shows one step at a time while the visitor scrolls through it. Without this
// script, or with reduced motion, it is a plain list. `moved` hears how far along it is, 0 to 1.
function pin(section, moved = () => {}) {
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
    const done = Math.min(1, Math.max(0, -section.getBoundingClientRect().top / Math.max(1, travel())));
    show(Math.min(steps.length - 1, Math.floor(done * steps.length)));
    moved(done);
  };
  tabs.forEach((tab, i) => {
    tab.addEventListener("click", () => {
      scrollTo({ top: section.offsetTop + ((i + 0.8) / steps.length) * travel(), behavior: "smooth" });
    });
  });
  section.classList.add("is-live");
  addEventListener("scroll", follow, { passive: true });
  addEventListener("resize", follow);
  follow();
}

if (!still) {
  const smooth = (at) => { const to = Math.min(1, Math.max(0, at)); return to * to * (3 - 2 * to); };
  // The phone turns, lies down, lets go of Hemi and comes close, a little ahead of the words.
  // Each pair is a place in the five steps and the picture that belongs there.
  const features = document.querySelector("#features");
  const LIT = "pictures/turn-39-on.webp";
  const turn = film(features.querySelector(".film"), "turn", 40, [LIT]);
  const along = [[0.3, 0], [1.1, 12], [1.8, 13], [2.2, 24], [2.8, 30], [3.3, 39]];
  pin(features, (done) => {
    const step = done * 5;
    const next = along.findIndex(([at]) => step < at);
    const [to, last] = along.at(next);
    const [from, first] = along[Math.max(0, (next < 0 ? along.length : next) - 1)];
    const at = next < 0 ? last : next === 0 ? 0 : first + ((step - from) / (to - from)) * (last - first);
    // Once it is close, the blank front gives a little, as if squeezed, and its light comes on.
    const squeezed = Math.min(1, Math.max(0, (step - 3.4) / 0.3));
    features.style.setProperty("--squeeze", Math.sin(Math.PI * squeezed).toFixed(3));
    turn(at, [[LIT, smooth((step - 3.55) / 0.2)]]);
  });
  // Hemi opens during the first of the seven steps and closes again during the last. Then it is
  // whole, and its light comes on.
  const inside = document.querySelector("#inside");
  // The part being described is lit and the others wait in the dark.
  const layers = (...numbers) => numbers.map((one) => `pictures/layer-${String(one).padStart(2, "0")}.webp`);
  const PARTS = { 1: layers(7, 9, 10), 2: layers(6, 8), 3: layers(2, 4), 4: layers(5, 6), 5: layers(1, 3) };
  const CLOSED_LIT = "pictures/apart-00-on.webp";
  const view = inside.querySelector(".film");
  const apart = film(view, "apart", 40, [...new Set(Object.values(PARTS).flat()), CLOSED_LIT]);
  pin(inside, (done) => {
    const step = done * 7;
    const open = Math.min(smooth((step - 0.15) / 0.85), smooth((6.75 - step) / 0.75));
    inside.style.setProperty("--apart", open.toFixed(3));
    const now = Math.floor(step);
    const seen = PARTS[now] ? smooth((step - now) / 0.2) * smooth((now + 1 - step) / 0.2) : 0;
    const lit = now < 6 ? (PARTS[now] ?? []).map((one) => [one, seen]) : [[CLOSED_LIT, smooth((step - 6.75) / 0.15)]];
    apart(open * 39, lit, 0.72 * seen);
  });

  // Hemi's eyes look toward the pointer.
  const face = document.querySelector(".scene-face .face");
  if (matchMedia("(hover: hover)").matches) {
    addEventListener("pointermove", (event) => {
      const box = face.getBoundingClientRect();
      if (box.bottom < 0) return;
      const near = (at, middle, across) => `${(3 * Math.max(-1, Math.min(1, (at - middle) / across))).toFixed(2)}px`;
      face.style.setProperty("--look-x", near(event.clientX, box.x + box.width / 2, innerWidth / 2));
      face.style.setProperty("--look-y", near(event.clientY, box.y + box.height / 2, innerHeight / 2));
    }, { passive: true });
  }
}

// The example plays once when it comes into sight: its words light up one after another, then the
// summary and the prompt appear. Without this script, or with reduced motion, all of it is there.
const talk = document.querySelector("#talk .trio");
if (!still && "IntersectionObserver" in window) {
  const said = talk.querySelector(".said");
  const words = said.textContent.split(" ").map((word, at, all) => {
    const one = document.createElement("span");
    one.textContent = word;
    one.style.setProperty("--at", (at / all.length).toFixed(3));
    return one;
  });
  said.replaceChildren(...words.flatMap((word) => [word, " "]));
  talk.classList.add("is-waiting");
  new IntersectionObserver((seen, watcher) => {
    if (!seen.some((entry) => entry.isIntersecting)) return;
    watcher.disconnect();
    talk.classList.add("is-playing");
    talk.classList.remove("is-waiting");
  }, { rootMargin: "0px 0px -35% 0px" }).observe(talk);
}

// The close-ups and the four places: each picture is uncovered once, when a visitor reaches it.
if (!still && "IntersectionObserver" in window) {
  const uncover = new IntersectionObserver((seen) => {
    for (const { target, isIntersecting } of seen) {
      if (!isIntersecting) continue;
      uncover.unobserve(target);
      target.classList.replace("is-covered", "is-uncovered");
    }
  }, { rootMargin: "0px 0px -15% 0px" });
  for (const list of document.querySelectorAll(".closeups, .places")) {
    [...list.children].forEach((one, at) => {
      one.style.setProperty("--turn", at);
      one.classList.add("is-covered");
      uncover.observe(one);
    });
  }
}

// The front of Hemi is one button, so the picture of it is one too. Without this script it is the
// picture with the light on.
const front = document.querySelector("#front");
const squeeze = document.createElement("button");
const hint = document.createElement("span");
const light = (on) => {
  squeeze.setAttribute("aria-pressed", String(on));
  hint.textContent = on ? "Squeeze again" : "Squeeze it";
};
squeeze.type = "button";
squeeze.className = "squeeze";
hint.className = "squeeze-hint";
squeeze.addEventListener("click", () => light(squeeze.getAttribute("aria-pressed") === "false"));
squeeze.append(...front.children, hint);
front.replaceWith(squeeze);
light(false);

// While no "Start recording" button is in sight, the App link in the bar lights up instead. Nothing
// floats over the page, so nothing can cover it.
if ("IntersectionObserver" in window) {
  const app = document.querySelector('.topbar-links a[href="app"]');
  const buttons = new Map();
  const watcher = new IntersectionObserver((seen) => {
    for (const entry of seen) buttons.set(entry.target, entry.isIntersecting);
    app.classList.toggle("is-calling", ![...buttons.values()].some(Boolean));
  });
  for (const button of document.querySelectorAll("main .cta")) watcher.observe(button);
}

// "Urgent things first": the example conversations start in the order they happened, and move
// into order of urgency when the visitor reaches them. Without this script, or with reduced
// motion, they are simply in their final order.
const day = document.querySelector(".day");

if (day && !still && "IntersectionObserver" in window) {
  const cards = [...day.children];
  const places = () => cards.map((card) => card.offsetTop);
  const asItHappened = () => {
    const tops = places();
    const gap = tops[1] - tops[0] - cards[0].offsetHeight;
    let top = tops[0];
    for (const card of [...cards].sort((a, b) => a.dataset.time - b.dataset.time)) {
      card.style.transform = `translateY(${top - card.offsetTop}px)`;
      top += card.offsetHeight + gap;
    }
  };
  day.classList.add("is-unsorted");
  asItHappened();
  addEventListener("resize", () => { if (day.classList.contains("is-unsorted")) asItHappened(); });
  new IntersectionObserver((seen, watcher) => {
    if (!seen.some((entry) => entry.isIntersecting)) return;
    watcher.disconnect();
    setTimeout(() => {
      day.classList.add("is-sorting");
      day.classList.remove("is-unsorted");
      for (const card of cards) card.style.transform = "";
    }, 900);
  }, { threshold: 0.45 }).observe(day);
}
