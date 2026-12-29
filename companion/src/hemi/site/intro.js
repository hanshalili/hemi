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
