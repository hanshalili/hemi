// Pictures of Hemi that move with the scroll. A film is a row of still pictures, drawn one at a
// time on a canvas that covers the picture already in the page. Until the first one has loaded,
// without this script or with reduced motion, that picture is what people see.
const name = (folder, at) => `pictures/${folder}-${String(at).padStart(2, "0")}.webp`;

export function film(view, folder, count, extras = []) {
  const still = view.querySelector("img");
  const canvas = document.createElement("canvas");
  const paint = canvas.getContext("2d");
  const loaded = new Map();
  let wanted = 0;
  let shown = 0;
  let over = [];
  let shade = 0;
  let drawing = false;

  const load = (source) => new Promise((done) => {
    const picture = new Image();
    picture.onload = () => { loaded.set(source, picture); ask(); done(); };
    picture.onerror = done;
    picture.src = source;
  });
  // The nearest picture that has arrived, so the film moves before it is complete.
  const nearest = (at) => {
    for (let away = 0; away < count; away += 1) {
      for (const one of [at - away, at + away]) {
        const picture = loaded.get(name(folder, one));
        if (picture) return picture;
      }
    }
    return null;
  };
  const draw = () => {
    drawing = false;
    shown += (wanted - shown) * 0.25;
    if (Math.abs(wanted - shown) < 0.05) shown = wanted;
    const picture = nearest(Math.round(shown));
    if (!picture) return;
    if (!canvas.isConnected) {
      canvas.width = picture.naturalWidth;
      canvas.height = picture.naturalHeight;
      still.after(canvas);
      still.style.visibility = "hidden";
    }
    paint.globalCompositeOperation = "source-over";
    paint.globalAlpha = 1;
    paint.clearRect(0, 0, canvas.width, canvas.height);
    paint.drawImage(picture, 0, 0);
    if (shade > 0) {
      paint.globalCompositeOperation = "source-atop";
      paint.fillStyle = `rgb(0 0 0 / ${shade})`;
      paint.fillRect(0, 0, canvas.width, canvas.height);
      paint.globalCompositeOperation = "source-over";
    }
    // What is drawn over the film belongs to the place it is moving to, so it waits until it is there.
    const there = Math.max(0, 1 - Math.abs(wanted - shown) / 2);
    for (const [source, seen] of over) {
      if (!loaded.has(source)) continue;
      paint.globalAlpha = seen * there;
      paint.drawImage(loaded.get(source), 0, 0);
    }
    if (shown !== wanted) ask();
  };
  const ask = () => {
    if (drawing) return;
    drawing = true;
    requestAnimationFrame(draw);
  };

  // Loading starts a little before the film comes into sight: a few pictures first, then the
  // ones between them.
  const start = async () => {
    const order = [];
    for (const step of [13, 4, 2, 1]) {
      for (let at = 0; at < count; at += step) if (!order.includes(at)) order.push(at);
    }
    const queue = [...order.map((at) => name(folder, at)), ...extras];
    await Promise.all(Array.from({ length: 6 }, async () => {
      while (queue.length) await load(queue.shift());
    }));
  };
  new IntersectionObserver((seen, watcher) => {
    if (!seen.some((entry) => entry.isIntersecting)) return;
    watcher.disconnect();
    start();
  }, { rootMargin: "150% 0px" }).observe(view);

  // `at` is a place in the film. `lit` is a list of [picture, how visible] drawn over it, after
  // the film itself is darkened by `dim`, 0 to 1.
  return (at, lit = [], dim = 0) => {
    wanted = Math.max(0, Math.min(count - 1, at));
    over = lit;
    shade = dim;
    ask();
  };
}
