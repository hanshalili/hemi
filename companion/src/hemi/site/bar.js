// Marks the page with the one the visitor just came from, "home" or "app", so bar.css can turn
// the face from how it stood there. It runs before the page is drawn, so nothing jumps.
(() => {
  const page = (path) => (/\/app(\.html)?$/.test(path) ? "app" : /\/(index\.html)?$/.test(path) ? "home" : "");
  try {
    const from = new URL(document.referrer);
    const was = from.origin === location.origin ? page(from.pathname) : "";
    if (was && was !== document.documentElement.dataset.page) document.documentElement.dataset.from = was;
  } catch {
    // No page before this one.
  }
})();
