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
  // The example is "said" word by word as the page scrolls, and the wave moves with it.
  const talk = document.querySelector("#talk");
  const said = talk.querySelector(".said");
  const wave = talk.querySelector(".wave");
  const words = said.textContent.split(" ").map((word) => {
    const one = document.createElement("span");
    one.textContent = word;
    return one;
  });
  said.replaceChildren(...words.flatMap((word) => [word, " "]));
  pin(talk, (done) => {
    // The first few are there on arrival, and all of them a little before the summary comes.
    const heard = 4 + Math.floor((done * 3 * words.length) / 0.8);
    words.forEach((word, i) => word.classList.toggle("is-said", i < heard));
    wave.style.setProperty("--loud", heard < words.length ? String(0.3 + 0.5 * Math.abs(Math.sin(heard * 1.7))) : "0");
  });
  pin(document.querySelector("#features"));
  // Hemi opens during the first of the seven steps and closes again during the last.
  const inside = document.querySelector("#inside");
  const smooth = (at) => { const to = Math.min(1, Math.max(0, at)); return to * to * (3 - 2 * to); };
  pin(inside, (done) => {
    const step = done * 7;
    inside.style.setProperty("--apart", Math.min(smooth((step - 0.15) / 0.85), smooth((6.75 - step) / 0.75)).toFixed(3));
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

// While no "Open Hemi" button is in sight, the App link in the bar lights up instead. Nothing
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
