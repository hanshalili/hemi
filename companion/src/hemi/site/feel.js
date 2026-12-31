// How the app answers a press or a finger: the small movements that say "that worked", "this came
// from there" and "there is nothing further". What they are for, and where each is used, is in
// docs/architecture.md under "Ten design ideas". With reduced motion nothing here moves.

const still = globalThis.matchMedia?.("(prefers-reduced-motion: reduce)") ?? { matches: true };
const EASE = "cubic-bezier(0.2, 0, 0, 1)";

// Pulled past its end, a thing follows the finger less and less, like a rubber band, and never
// farther than its own size.
export function rubber(past, size) {
  return (past * size * 0.55) / (size + 0.55 * Math.abs(past));
}
// Where a drawer stands after the finger moved it `moved` pixels: along with the finger when it is
// pushed away to the left, and on the rubber band when it is pulled past fully open.
export const drawerAt = (moved, size) => (moved > 0 ? rubber(moved, size) : Math.max(moved, -size));
// Let go, it closes if it is more than half away, or on its way there. `speed` is pixels a millisecond.
export const drawerCloses = (moved, speed, size) => moved < 0 && moved + speed * 160 < -size / 2;

// A copy or a save worked: the button swells once and shows it for a moment (`.is-done` in hemi.css).
const showing = new WeakMap();
export function worked(button, after = () => {}) {
  clearTimeout(showing.get(button));
  button.classList.add("is-done");
  if (!still.matches) button.animate({ scale: [1, 1.06, 1] }, { duration: 260, easing: "ease-out" });
  showing.set(button, setTimeout(() => {
    button.classList.remove("is-done");
    after();
  }, 1600));
}

// A window grows a little out of the button that opened it. Opened with the keyboard it is just
// there: whoever uses keys is not looking at the button, and wants it at once.
let pressed = null;
globalThis.document?.addEventListener("click", (event) => {
  pressed = event.detail ? { x: event.clientX, y: event.clientY, at: event.timeStamp } : null;
}, true);
export function openFrom(dialog) {
  dialog.showModal();
  if (!pressed || performance.now() - pressed.at > 1000 || still.matches) return;
  const box = dialog.getBoundingClientRect();
  dialog.style.transformOrigin = `${pressed.x - box.left}px ${pressed.y - box.top}px`;
  dialog.animate({ scale: [0.94, 1], opacity: [0, 1] }, { duration: 220, easing: EASE });
}

// A window grows out of a smaller copy of itself, or goes back into it. It keeps its proportions, and
// what the copy does not show yet stays masked, so nothing in it is squeezed.
export function growFrom(big, small, back = false) {
  const from = small?.isConnected && small.getBoundingClientRect();
  if (!from?.width || still.matches) return Promise.resolve();
  const to = big.getBoundingClientRect();
  const size = from.width / to.width;
  const start = {
    transform: `translate(${from.left - to.left}px, ${from.top - to.top}px) scale(${size})`,
    clipPath: `inset(0 0 ${Math.max(0, to.height - from.height / size)}px 0 round 1.25rem)`,
  };
  const frames = [start, { transform: "none", clipPath: "inset(0 round 1.25rem)" }];
  big.style.transformOrigin = "0 0";
  return big.animate(back ? frames.reverse() : frames, { duration: back ? 260 : 380, easing: "cubic-bezier(0.3, 0, 0.1, 1)" })
    .finished.catch(() => {});
}

// A drawer at the left edge that a finger can push away. Scrolling up and down stays the browser's
// (`touch-action: pan-y` in hemi.css).
export function drawer(side, isOpen, close) {
  let drag = null;
  side.addEventListener("pointerdown", (event) => {
    if (event.pointerType !== "touch" || !event.isPrimary || !isOpen()) return;
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY, last: event.clientX, at: event.timeStamp, speed: 0, on: false };
  });
  side.addEventListener("pointermove", (event) => {
    if (event.pointerId !== drag?.id) return;
    const across = event.clientX - drag.x;
    if (!drag.on) {
      if (Math.abs(across) < 8 || Math.abs(across) < Math.abs(event.clientY - drag.y)) return;
      drag.on = true;
      drag.x = event.clientX;
      side.setPointerCapture(drag.id);
      side.style.transition = "none";
    }
    drag.speed = (event.clientX - drag.last) / Math.max(1, event.timeStamp - drag.at);
    drag.last = event.clientX;
    drag.at = event.timeStamp;
    side.style.transform = `translateX(${drawerAt(event.clientX - drag.x, side.offsetWidth)}px)`;
  });
  const done = (event) => {
    if (event.pointerId !== drag?.id) return;
    const { on, x, last, at, speed } = drag;
    drag = null;
    if (!on) return;
    // From where the finger left it, the drawer's own transition takes it the rest of the way.
    side.style.transition = "";
    side.style.transform = "";
    // A finger that stopped before it lifted has no speed left.
    const now = event.timeStamp - at > 80 ? 0 : speed;
    if (event.type === "pointerup" && drawerCloses(last - x, now, side.offsetWidth)) close();
  };
  side.addEventListener("pointerup", done);
  side.addEventListener("pointercancel", done);
}
