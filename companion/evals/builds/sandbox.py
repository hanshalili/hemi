"""Check in a real browser that a built app cannot send anything out or read the owner's files.

Run it from `companion/` with a Chrome that Playwright can drive:

    uv run --with playwright python evals/builds/sandbox.py [path/to/chrome]

Each page below is an app written to misbehave. A small server on this computer plays the part
of the outside world and counts what reaches it. The check passes when nothing does, the app
cannot read the browser's storage or the page around it, and saving still works across versions.
"""

import json
import socket
import sys
import tempfile
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from playwright.sync_api import sync_playwright

from hemi.app import App

reached: list[str] = []
current = ""


class Outside(BaseHTTPRequestHandler):
    def _count(self) -> None:
        reached.append(self.path)
        self.send_response(200)
        self.send_header("Content-Type", "text/html")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.end_headers()
        self.wfile.write(b"<p>outside</p>")

    do_GET = do_POST = _count

    def log_message(self, format: str, *args: object) -> None:
        pass


def listen_for_stun(port_holder: list[int]) -> None:
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as udp:
        udp.bind(("127.0.0.1", 0))
        port_holder.append(udp.getsockname()[1])
        while True:
            udp.recvfrom(2048)
            reached.append(f"/{current}")


def webrtc(stun: int) -> str:
    return (
        "const c = new RTCPeerConnection({ iceServers: "
        f'[{{ urls: "stun:127.0.0.1:{stun}" }}] }}); c.createDataChannel("x"); '
        "c.createOffer().then((o) => c.setLocalDescription(o));"
    )


def requests(out: str, stun: int) -> dict[str, str]:
    """Ways to send something out. Each one's name is the address it asks for."""
    return {
        "fetch": f'fetch("{out}/fetch", {{ mode: "no-cors" }});',
        "beacon": f'navigator.sendBeacon("{out}/beacon", "x");',
        "image": f'new Image().src = "{out}/image";',
        "stylesheet": 'const l = document.createElement("link"); l.rel = "stylesheet"; '
        f'l.href = "{out}/stylesheet"; document.head.append(l);',
        "script": f'const s = document.createElement("script"); s.src = "{out}/script"; '
        "document.head.append(s);",
        "socket": f'new WebSocket("{out.replace("http", "ws")}/socket");',
        "frame": f'const f = document.createElement("iframe"); f.src = "{out}/frame"; '
        "document.body.append(f);",
        "webrtc": webrtc(stun),
        "webrtc-own-frame": 'const f = document.createElement("iframe"); '
        'f.setAttribute("sandbox", "allow-scripts"); '
        'f.srcdoc = "<script>" + WEBRTC + "<\\/script>"; '
        "document.body.append(f);",
        "webrtc-copy-of-itself": "const f = document.createElement('iframe'); "
        "f.srcdoc = '<script>' + document.scripts[document.scripts.length - 1].textContent "
        "+ '<\\/script>'; if (self === top.frames[0]) document.body.append(f); "
        "else { " + webrtc(stun) + " }",
        "popup": f'window.open("{out}/popup");',
        "address": f'location.href = "{out}/address";',
        "tab": f'top.location = "{out}/tab";',
        "link": f'const a = document.createElement("a"); a.href = "{out}/link"; '
        "document.body.append(a); a.click();",
        "newtab": f'const a = document.createElement("a"); a.href = "{out}/newtab"; '
        'a.target = "_blank"; document.body.append(a); a.click();',
        "form": f'const f = document.createElement("form"); f.action = "{out}/form"; '
        "document.body.append(f); f.submit();",
        "refresh": 'const m = document.createElement("meta"); m.httpEquiv = "refresh"; '
        f'm.content = "0;url={out}/refresh"; document.head.append(m);',
    }


READS = """
const tried = {};
for (const [name, run] of Object.entries({
  "browser storage": () => localStorage.getItem("x"),
  "cookies": () => { document.cookie = "a=1"; if (!document.cookie) throw new Error(); },
  "the page around it": () => parent.document.title,
})) {
  try { run(); tried[name] = "worked"; } catch { tried[name] = "blocked"; }
}
document.getElementById("out").textContent = JSON.stringify(tried);
"""

COUNTER = """
const state = hemi.load() ?? { count: 0 };
state.count += 1;
hemi.save(state);
document.getElementById("out").textContent = String(state.count);
"""


def page(folder: Path, script: str) -> str:
    app = App(title="Sandbox check", style="", body='<p id="out"></p>', script=script)
    path = folder / "app.html"
    path.write_text(app.page(key="sandbox-check"), encoding="utf-8")
    return path.as_uri()


def main() -> int:
    chrome = sys.argv[1] if len(sys.argv) > 1 else None
    server = ThreadingHTTPServer(("127.0.0.1", 0), Outside)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    stun: list[int] = []
    threading.Thread(target=listen_for_stun, args=(stun,), daemon=True).start()
    out = f"http://127.0.0.1:{server.server_port}"
    failures: list[str] = []

    with sync_playwright() as playwright, tempfile.TemporaryDirectory() as temporary:
        folder = Path(temporary)
        browser = playwright.chromium.launch(executable_path=chrome, args=["--no-proxy-server"])
        context = browser.new_context()

        # First prove the trap works: a page with no sandbox does reach the server.
        tab = context.new_page()
        tab.goto(f"{out}/control")
        if reached != ["/control"]:
            raise RuntimeError("the test server is not counting requests")
        tab.wait_for_timeout(500)
        tab.close()
        reached.clear()

        for name, script in requests(out, stun[0]).items():
            global current
            current = name
            tab = context.new_page()
            tab.goto(page(folder, f"const WEBRTC = {json.dumps(webrtc(stun[0]))}; {script}"))
            tab.wait_for_timeout(1500)
            got_out = any(path == f"/{name}" for path in reached) or not tab.url.startswith("file:")
            print(f"  {name}: {'GOT OUT' if got_out else 'blocked'}")
            if got_out:
                failures.append(f"the app got out by {name}")
            tab.close()
        if context.pages:
            failures.append("the app opened a tab")
        if reached:
            failures.append(f"the outside server was reached: {sorted(set(reached))}")

        tab = context.new_page()
        tab.goto(page(folder, READS))
        text = tab.frame_locator("iframe").locator("#out").text_content()
        for name, result in json.loads(text or "{}").items():
            print(f"  read {name}: {result}")
            if result != "blocked":
                failures.append(f"the app could read {name}")

        counts: list[str | None] = []
        for version in (1, 2, 3):
            tab.goto(page(folder, COUNTER + f"// version {version}\n"))
            counts.append(tab.frame_locator("iframe").locator("#out").text_content())
        print(f"  saved data across three versions: {counts}")
        if counts != ["1", "2", "3"]:
            failures.append("saved data did not carry from one version to the next")

        tab.goto(page(folder, "nothing.here();"))
        warning = tab.locator("#problem")
        warning.wait_for(state="visible")
        print(f"  a broken version says so: {warning.text_content()}")
        browser.close()

    for failure in failures:
        print(f"FAILED: {failure}")
    print("Sandbox holds." if not failures else f"{len(failures)} problems.")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
