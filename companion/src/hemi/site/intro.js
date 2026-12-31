// "Your whole day, sorted": the example conversations start in the order they happened, and move
// into order of urgency when the visitor reaches them. Without this script, or with reduced
// motion, they are simply in their final order.
const day = document.querySelector(".day");
const still = matchMedia("(prefers-reduced-motion: reduce)").matches;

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
