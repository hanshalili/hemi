// The top bar's small script. It runs before the page is drawn, so nothing jumps.
// 1. It marks the page with the one the visitor just came from, "home" or "app", so bar.css can
//    spin the face from how it stood there.
// 2. It gets the other page ready ahead of the tap, so going between Home and the app shows at
//    once: Chrome draws the other page in the background, and other browsers such as Safari
//    are handed its files early so they come from the browser's own store.
(() => {
  // An iPhone shows a press on a button only on a page that listens for touches.
  document.addEventListener("touchstart", () => {}, { passive: true });
  const root = document.documentElement;
  const page = (path) => (/\/app(\.html)?$/.test(path) ? "app" : /\/(index\.html)?$/.test(path) ? "home" : "");
  const mark = () => {
    try {
      const from = new URL(document.referrer);
      const was = from.origin === location.origin ? page(from.pathname) : "";
      if (was && was !== root.dataset.page) root.dataset.from = was;
    } catch {
      // No page before this one.
    }
  };
  // A page drawn in the background is marked when it is shown, so the spin starts then.
  if (document.prerendering) document.addEventListener("prerenderingchange", mark, { once: true });
  else mark();

  // On the Mac there is no Home page, and the page there carries a key in place of "{{key}}".
  const key = document.querySelector('meta[name="hemi-key"]')?.content;
  if (!location.protocol.startsWith("http") || (key && key !== "{{key}}")) return;
  const other = root.dataset.page === "app"
    ? ["./", "intro.css", "intro.js", "library.js"]
    : ["app", "hemi.js", "library.js", "browser.js"];
  const ready = () => {
    if (navigator.connection?.saveData) return;
    if (HTMLScriptElement.supports?.("speculationrules")) {
      const rules = document.createElement("script");
      rules.type = "speculationrules";
      rules.textContent = JSON.stringify({ prerender: [{ urls: [other[0]], eagerness: "immediate" }] });
      document.head.append(rules);
    }
    // Always hand the files over as well: a browser may know the rule above and still not
    // draw pages ahead, and a file that is already stored costs nothing to ask for again.
    for (const file of other) fetch(file, { credentials: "same-origin" }).catch(() => {});
  };
  if (document.prerendering) return;
  if (document.readyState === "complete") setTimeout(ready, 0);
  else addEventListener("load", () => setTimeout(ready, 0), { once: true });
})();
