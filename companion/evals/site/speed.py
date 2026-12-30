"""How long does going between Home and the app take? Run it before and after a change.

    uv run --with playwright python evals/site/speed.py /usr/bin/google-chrome [site folder]

It serves the site the way Cloudflare does (an ETag on every file, and the cache lifetime in
`_headers` if the folder has one), makes every answer wait as a phone connection would, and
times from the tap on a link in the top bar to the first thing drawn on the next page. It
runs twice per connection: as Chrome, which can draw the next page ahead of the tap, and as
a browser that cannot, which is how Safari gets there. It is Chrome's engine both times;
Safari itself is not measured here.
"""

from __future__ import annotations

import hashlib
import re
import statistics
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from playwright.sync_api import Page, sync_playwright

SITE = Path(__file__).parents[2] / "src" / "hemi" / "site"
TYPES = {
    ".html": "text/html",
    ".css": "text/css",
    ".js": "text/javascript",
    ".svg": "image/svg+xml",
    ".png": "image/png",
}
CONNECTIONS = {"fast": 0.02, "slow phone": 0.3}

# Runs on the page that was just opened: milliseconds from the tap to its first paint.
TOOK = """async () => {
  const paint = await new Promise((done) => {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries())
        if (entry.name === "first-contentful-paint") done(entry.startTime);
    }).observe({ type: "paint", buffered: true });
  });
  const shown = performance.getEntriesByType("navigation")[0].activationStart || 0;
  const tap = Number(sessionStorage.getItem("tap"));
  return Math.max(0, performance.timeOrigin + Math.max(paint, shown) - tap);
}"""
NO_HEAD_START = "HTMLScriptElement.supports = () => false;"


def serve(site: Path, wait: list[float]) -> ThreadingHTTPServer:
    lifetime = "public, max-age=0, must-revalidate"
    headers = site / "_headers"
    if headers.exists():
        found = re.search(r"Cache-Control:\s*(.+)", headers.read_text())
        if found:
            lifetime = found.group(1).strip()

    class Handler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def do_GET(self) -> None:
            time.sleep(wait[0])
            name = self.path.split("?")[0].lstrip("/") or "index.html"
            file = site / name
            if not file.suffix:
                file = file.with_suffix(".html")
            if file.parent != site or not file.is_file() or file.name.startswith("_"):
                self.send_response(404)
                self.send_header("Content-Length", "0")
                self.end_headers()
                return
            body = file.read_bytes()
            tag = '"' + hashlib.md5(body).hexdigest() + '"'
            same = self.headers.get("If-None-Match") == tag
            self.send_response(304 if same else 200)
            self.send_header("ETag", tag)
            self.send_header("Cache-Control", lifetime)
            if same:
                self.end_headers()
                return
            self.send_header("Content-Type", TYPES.get(file.suffix, "application/octet-stream"))
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, format: str, *args: object) -> None:
            pass

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server


def switch(page: Page, link: str, to: str) -> float:
    page.wait_for_timeout(2500)  # A person reads the page before tapping.
    page.evaluate("sessionStorage.setItem('tap', String(Date.now()))")
    page.click(f'.topbar a[href="{link}"], .top a[href="{link}"], #site-links a[href="{link}"]')
    page.wait_for_url(to)
    return page.evaluate(TOOK)


def main() -> None:
    chrome = sys.argv[1]
    site = Path(sys.argv[2]) if len(sys.argv) > 2 else SITE
    wait = [0.0]
    server = serve(site, wait)
    address = f"http://127.0.0.1:{server.server_address[1]}/"
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path=chrome, args=["--no-proxy-server"])
        for name, seconds in CONNECTIONS.items():
            for kind in ("with a head start (Chrome)", "without one (like Safari)"):
                context = browser.new_context(viewport={"width": 393, "height": 852})
                if kind.startswith("without"):
                    context.add_init_script(NO_HEAD_START)
                page = context.new_page()
                wait[0] = seconds
                page.goto(address)
                to_app, to_home = [], []
                for _ in range(3):
                    to_app.append(switch(page, "app", "**/app"))
                    to_home.append(switch(page, "./", address))
                context.close()
                print(
                    f"{name}, {kind}: Home to App {statistics.median(to_app):.0f} ms, "
                    f"App to Home {statistics.median(to_home):.0f} ms"
                )
        browser.close()
    server.shutdown()


if __name__ == "__main__":
    main()
