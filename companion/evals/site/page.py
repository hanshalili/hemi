"""Drives Hemi's page in a real Chrome and checks what a visitor can do with it.

    uv run --with playwright python evals/site/page.py [path/to/chrome] [folder for screenshots]

The page's ears are replaced with a stand-in that says made-up lines, so no microphone or
speech model is needed. Everything else is the real page from `src/hemi/site/`.
"""

from __future__ import annotations

import functools
import http.server
import re
import sys
import threading
from collections.abc import Callable
from pathlib import Path
from typing import Any
from urllib.parse import quote

from playwright.sync_api import Page, Route, ViewportSize, expect, sync_playwright

SITE = Path(__file__).parents[2] / "src" / "hemi" / "site"

# Every check but the tutorial's own starts on a device that has seen the tutorial.
# The boxed first version has no storage of its own, so it is left alone.
SEEN = """
if (window === window.top && !sessionStorage.getItem('first-visit'))
  localStorage.setItem('hemi.tour', 'seen');
"""

STAND_IN = """
window.hemiDemo = {
  canBuild: false,
  canKeep: true,
  canCloud: true,
  canTidy: true,
  canBetterEars: !/iPhone/.test(navigator.userAgent),
  betterEars() { return window.earsOn === true; },
  setBetterEars(on) { window.earsOn = on; },
  cloud() { return window.cloudOn !== false; },
  setCloud(on) { window.cloudOn = on; },
  records: true,
  download: 160,
  connect(receive) { window.hemiSay = receive; receive({ type: "state", state: "idle" }); },
  async start() { window.hemiSay({ type: "state", state: "listening" }); },
  async stop() { window.hemiSay({ type: "state", state: "idle" }); },
  async voices(speaker) { window.voicesOpened = speaker ?? true; },
};
window.hear = (conversation, number, text) => window.hemiSay({
  type: "heard", id: `${conversation}-${number}`, conversation, speaker: "",
  at: new Date().toISOString(), text,
});
"""


IPHONE = (
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 "
    "(KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1"
)

# The only thing the page may keep without being asked is the menu choices, which are settings
# and hold no words anyone said.
NOTHING_HEARD_IS_KEPT = (
    "Object.keys(localStorage).every((key) => ['hemi.choices', 'hemi.tour'].includes(key))"
)


class Quiet(http.server.SimpleHTTPRequestHandler):
    def translate_path(self, path: str) -> str:
        # Cloudflare serves app.html at /app, and the pages link to it that way.
        found = super().translate_path(path)
        return found + ".html" if Path(found + ".html").is_file() else found

    def log_message(self, format: str, *args: object) -> None:
        pass

    def do_POST(self) -> None:
        """Hemi looks for facts about the person beside everything else. Here it finds none."""
        self.rfile.read(int(self.headers["content-length"]))
        about = self.path == "/api/about"
        self.send_response(200 if about else 501)
        self.end_headers()
        self.wfile.write(b'{"about": []}' if about else b"{}")


ON_THE_MAC = """
window.hemiDemo = {
  connect(receive) { window.hemiSay = receive; receive({ type: "state", state: "idle" }); },
  async start() {}, async stop() {},
  async build(text) { window.built = text; },
  async answer(yes) { window.answered = yes; },
};
"""


SUMMARY = {
    "title": "Bill splitting app",
    "summary": "You want an app that splits bills.",
    "points": ["It should remember who paid last time."],
    "steps": [
        {"text": "Ask Noor how she tracks bills", "by": "Eli"},
        {"text": "Sketch the first screen", "by": ""},
    ],
    "project": {"name": "Fair Split", "goal": "An app that splits a bill between friends."},
}


FIRST_VERSION = """<!doctype html><html><head><title>Counter</title>
<style>b { color: white }</style></head>
<body><b id="count">0</b> <button id="more" disabled>More</button><script>
let count = 0;
document.getElementById("more").addEventListener("click", () => {
  document.getElementById("count").textContent = count += 1;
});
// Pressed only once it can answer, or a slow computer presses it too early.
document.getElementById("more").disabled = false;
</script></body></html>"""


# Where the accessory is in one of the two pictures with its measures, and the line beside it.
BODY_AND_LINE = """(which) => {
  const figure = document.querySelectorAll('.sizes figure')[which];
  const image = figure.querySelector('img');
  const { naturalWidth: width, naturalHeight: height } = image;
  const pen = Object.assign(document.createElement('canvas'), { width, height }).getContext('2d');
  pen.drawImage(image, 0, 0);
  const seen = pen.getImageData(0, 0, width, height).data;
  let [left, right, top, bottom] = [width, 0, height, 0];
  for (let at = 0; at < width * height; at += 1) {
    if (seen[at * 4 + 3] < 128) continue;
    const x = at % width, y = Math.floor(at / width);
    [left, right] = [Math.min(left, x), Math.max(right, x + 1)];
    [top, bottom] = [Math.min(top, y), Math.max(bottom, y + 1)];
  }
  const box = image.getBoundingClientRect(), by = box.width / width;
  const body = { left: box.left + left * by, right: box.left + right * by };
  Object.assign(body, { top: box.top + top * by, bottom: box.top + bottom * by });
  return [body, figure.querySelector('figcaption').getBoundingClientRect().toJSON()];
}"""


def start(page: Page) -> None:
    """One press starts a recording, with no question first."""
    page.click("#listen-big")
    expect(page.locator("dialog[open]")).to_have_count(0)
    expect(page.locator("#app")).to_have_attribute("data-state", "listening")


def in_settings(page: Page, press: str) -> None:
    """Presses one thing in Settings, which opens from the sidebar."""
    page.click("#open-settings")
    page.click(press)


# How far a finger can be off the middle of each button in sight and still press it. What is smaller
# than a centimetre or so (43 pixels, 44 less a rounding) is named.
TOO_SMALL = """() => {
  const top = document.querySelector("dialog[open]") ?? document.body;
  const small = [];
  for (const one of top.querySelectorAll("button, a, select, label.check")) {
    const box = one.getBoundingClientRect();
    const x = box.left + box.width / 2, y = box.top + box.height / 2;
    const mine = (left, height) => {
      const there = document.elementFromPoint(left, height);
      return Boolean(there) && (there === one || one.contains(there));
    };
    // One that is half scrolled out of its window is not being pressed there.
    const pane = one.closest(".pane-work, .stream")?.getBoundingClientRect();
    if (pane && (box.bottom > pane.bottom - 15 || box.top < pane.top + 15)) continue;
    if (box.width < 2 || y > innerHeight - 22 || y < 0 || !mine(x, y)) continue;
    const reach = (across, down) => {
      let far = 0;
      while (far < 60 && mine(x + across * (far + 1), y + down * (far + 1))) far += 1;
      return far;
    };
    const wide = reach(-1, 0) + reach(1, 0) + 1, high = reach(0, -1) + reach(0, 1) + 1;
    if (wide < 43 || high < 43) small.push(`${one.id || one.textContent.trim()} ${wide}x${high}`);
  }
  return small;
}"""


def big_enough(page: Page, where: str) -> None:
    """Where a finger is used, every button in sight is easy to hit."""
    page.wait_for_timeout(700)
    small = page.evaluate(TOO_SMALL)
    assert not small or not page.evaluate("matchMedia('(pointer: coarse)').matches"), (where, small)


def check_tour(page: Page, shot: Callable[[str], None]) -> None:
    """A device that opens Hemi for the first time gets a few short steps, once."""
    page.evaluate(
        "sessionStorage.setItem('first-visit', '1'); localStorage.removeItem('hemi.tour')"
    )
    page.reload()
    steps = (None, "#listen-big", "#chat-big", "#talk-big")
    titles = ("on your mind?", "Press to record", "Or chat with Hemi", "Talk with Hemi")
    for number, (target, words) in enumerate(zip(steps, titles, strict=True), start=1):
        expect(page.locator("#tour h2")).to_contain_text(words)
        expect(page.locator("#tour")).to_contain_text(f"{number} of 4")
        expect(page.locator(".orb-button.is-now")).to_have_count(1 if target else 0)
        if target:
            expect(page.locator(target)).to_contain_class("is-now")
        tour, orb = page.locator("#tour").bounding_box(), page.locator("#orb").bounding_box()
        assert tour and orb and tour["y"] + tour["height"] < orb["y"], (tour, orb)
        page.wait_for_timeout(600)
        shot(f"tour-{number}")
        page.click("#tour .button-main")
    expect(page.locator("#tour")).to_be_hidden()
    # It stays away once seen, until someone asks for it in Settings. Skip and Escape end it, and
    # so does using one of the real buttons.
    page.reload()
    expect(page.locator("#listen-big")).to_be_visible()
    expect(page.locator("#tour")).to_be_hidden()
    for end in ("skip", "escape", "type"):
        in_settings(page, "#show-tour")
        expect(page.locator("#tour")).to_be_visible()
        if end == "skip":
            page.click("#tour >> text=Skip")
        elif end == "escape":
            page.keyboard.press("Escape")
        else:
            page.click("#chat-big")
            expect(page.locator("#composer")).to_be_visible()
            page.press("#ask", "Escape")
        expect(page.locator("#tour")).to_be_hidden()
    page.evaluate("sessionStorage.removeItem('first-visit')")


def light_in_film(page: Page, section: str, along: float, glows: bool) -> None:
    """Scrolls a pinned section and waits until Hemi glows in its picture, or does not."""
    page.evaluate(
        "([name, along]) => { const it = document.getElementById(name);"
        " scrollTo(0, it.offsetTop + along * (it.offsetHeight - innerHeight)); }",
        [section, along],
    )
    expect(page.locator(f"#{section} .film")).to_contain_class("is-there")
    expect(page.locator(f"#{section} .film-lit")).to_have_css("opacity", "1" if glows else "0")


def check_building(page: Page, address: str) -> None:
    """On the Mac the page can build, and keeping in the browser is not offered."""
    page.goto(address + "app.html")
    expect(page.locator("#cloud-row")).to_be_hidden()
    expect(page.locator("#voices")).to_be_hidden()
    page.click("#chat-big")
    page.click("#example")
    page.click("#send")
    page.click("#agree-build >> text=They agreed")
    expect(page.locator(".turn")).to_have_count(11)
    assert "Noor:" in page.evaluate("window.built")
    page.evaluate("hemiSay({ type: 'build', state: 'reading' })")
    expect(page.locator("#turns-home")).to_contain_text("Reading the conversation")
    offer = "{ type: 'offer', kind: 'build', because: 'everyone agreed', ideas: ['A weekly rota'] }"
    page.evaluate(f"hemiSay({offer})")
    page.evaluate("hemiSay({ type: 'build', state: 'idle' })")
    page.click("text=Build it")
    page.wait_for_function("window.answered === true")
    assert page.evaluate(NOTHING_HEARD_IS_KEPT)
    # What was worked out leaves the page with its session.
    expect(page.locator("#work")).to_contain_text("The idea")
    page.click("#new")
    expect(page.locator("#work")).to_be_empty()


def serve() -> http.server.ThreadingHTTPServer:
    handler = functools.partial(Quiet, directory=str(SITE))
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server


def check(page: Page, address: str, shots: Path | None) -> None:
    def shot(name: str) -> None:
        if shots:
            page.screenshot(path=str(shots / f"{name}.png"))

    problems: list[str] = []
    page.on("pageerror", lambda error: problems.append(str(error)))
    page.on(
        "console",
        lambda message: problems.append(message.text) if message.type == "error" else None,
    )

    # Hemi's AI is a stand-in too: it notes what it was sent and answers with a fixed prompt.
    asked: list[object] = []
    answers: list[tuple[int, dict[str, str]]] = []

    def hemi_ai(route: Route) -> None:
        asked.append(route.request.post_data_json)
        status, body = answers.pop(0) if answers else (200, {"prompt": "I want a snack rota app."})
        route.fulfill(status=status, json=body)

    page.route("**/api/prompt", hemi_ai)

    summed: list[dict[str, list[dict[str, str]]]] = []
    summaries: list[tuple[int, dict[str, object]]] = []

    def hemi_sums(route: Route) -> None:
        summed.append(route.request.post_data_json)
        status, body = summaries.pop(0) if summaries else (200, {"notes": SUMMARY})
        route.fulfill(status=status, json=body)

    page.route("**/api/sum", hemi_sums)

    built: list[dict[str, object]] = []

    def hemi_builds(route: Route) -> None:
        built.append(route.request.post_data_json)
        route.fulfill(json={"page": FIRST_VERSION})

    page.route("**/api/build", hemi_builds)

    page.goto(address + "app.html")
    # The chat has no title or label of its own: the name is beside the face in the top bar.
    expect(page.locator(".bar")).to_be_hidden()
    expect(page.locator("#keep, #playback, #agree, #first-listen")).to_have_count(0)
    expect(page.locator("#welcome")).not_to_contain_text("Ready when everyone is")

    # Voices opens what the voices file provides.
    page.click("#voices")
    page.wait_for_function("window.voicesOpened === true")

    # There are no made-up sessions.
    expect(page.locator("#no-conversations")).to_contain_text("Nothing yet")
    expect(page.get_by_text("Snack rota")).to_have_count(0)

    # The start screen is the face and the circle, with the tutorial put away. The models are not
    # connected, so their menus are not there.
    expect(page.locator("#tour")).to_be_hidden()
    expect(page.locator("#talk, #project-button")).to_have_count(0)
    for unfinished in ("#model-button", "#mode-button", "#composer"):
        expect(page.locator(unfinished)).to_be_hidden()
    shot("1-start")

    # "Sessions" and its plus bring back the start screen, and open no empty session.
    for button in ("#conversations-title", "#new"):
        page.click("#chat-big")
        expect(page.locator("#orb")).to_be_hidden()
        listed = page.locator("#conversations li").count()
        page.click(button)
        for one in ("#listen-big", "#talk-big", "#chat-big"):
            expect(page.locator(one)).to_be_visible()
        expect(page.locator("#split .pane-work")).to_be_hidden()
        assert page.locator("#conversations li").count() == listed

    # On a computer the face is large. With the sidebar open, the face and the circle
    # are centred in the space beside it, to the pixel, at several window
    # widths. With the sidebar hidden they are centred in the whole window.
    middle_of = (
        "(id) => { const box = document.querySelector(id).getBoundingClientRect();"
        " return box.x + box.width / 2; }"
    )
    for width in (1024, 1280, 1440, 1920):
        page.set_viewport_size({"width": width, "height": 800})
        beside = 272 + (width - 272) / 2
        for part in ("#welcome .center-face", "#welcome-line", "#orb"):
            assert abs(page.evaluate(middle_of, part) - beside) < 1, (width, part)
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    page.set_viewport_size({"width": 1280, "height": 800})
    face = page.locator("#welcome .center-face").bounding_box()
    ring = page.locator("#orb").bounding_box()
    assert face and ring and face["width"] >= 150, face
    assert face["y"] + face["height"] < ring["y"] - 60, (face, ring)
    page.click("#open-side")
    page.wait_for_function(f"Math.abs(({middle_of})('#welcome .center-face') - 640) < 1")
    for part in ("#welcome-line", "#orb"):
        assert abs(page.evaluate(middle_of, part) - 640) < 1, part
    expect(page.locator("#side")).to_be_hidden()
    page.click("#open-side")
    page.wait_for_function(f"Math.abs(({middle_of})('#welcome .center-face') - 776) < 1")
    expect(page.locator("#side")).to_be_visible()
    # The opening screen is one circle with three round buttons in an upside-down triangle:
    # Record and Talk with Hemi on top, Type under them. There is no typing box until Type.
    boxes = [page.locator(it).bounding_box() for it in ("#listen-big", "#talk-big", "#chat-big")]
    orb = page.locator("#orb").bounding_box()
    assert all(boxes) and orb
    listen, talk, chat = boxes
    assert abs(listen["y"] - talk["y"]) < 1 and listen["x"] < chat["x"] < talk["x"], boxes
    assert chat["y"] > listen["y"] + listen["height"] * 0.8, boxes
    for box in boxes:
        middle = (box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
        centre = (orb["x"] + orb["width"] / 2, orb["y"] + orb["height"] / 2)
        away = ((middle[0] - centre[0]) ** 2 + (middle[1] - centre[1]) ** 2) ** 0.5
        assert away + box["width"] / 2 < orb["width"] / 2, (box, orb)
    expect(page.locator("#composer")).to_be_hidden()
    # Talking with Hemi is honest that it is not here yet, without a message box.
    page.click("#talk-big")
    expect(page.locator("#alert")).to_be_hidden()
    expect(page.locator("#welcome-line")).to_have_text("Talking with Hemi is coming soon.")
    expect(page.locator("#welcome-line")).to_have_text("")

    check_tour(page, shot)

    # The example shows a whole result at once. It uses no microphone and no AI, and is not
    # listed or saved.
    in_settings(page, "#show-tour")
    page.click("#tour >> text=Try an example")
    expect(page.locator("#title-tag")).to_have_text("Example")
    expect(page.locator("#turns-home .turn")).to_have_count(4)
    expect(page.locator("#work .work-about")).to_contain_text("whose turn it is to cook")
    expect(page.locator("#work .step")).to_have_count(2)
    expect(page.locator(".prompt-full")).to_contain_text("Build a small web app")
    expect(page.locator("#work")).to_contain_text("Nothing was recorded or sent.")
    for part in ("#bar-actions", "#sum-up", ".turn-tools"):
        expect(page.locator(part)).to_be_hidden()
    expect(page.locator("#title")).to_be_disabled()
    expect(page.locator("#app")).to_have_attribute("data-state", "idle")
    assert not asked and not summed
    page.click("#work .step .button >> nth=0")
    expect(page.locator("#hand-agreed")).to_be_hidden()
    expect(page.locator("#hand-copy")).to_be_enabled()
    page.click("#hand >> text=Close")
    expect(page.locator("#conversations li")).to_have_count(0)
    assert page.evaluate("localStorage.getItem('hemi.conversations')") is None
    shot("1a-example")
    # Recording is one press away from it, and leaves nothing of it behind.
    start(page)
    expect(page.locator("#title-tag, #turns-home .turn")).to_have_count(1)
    expect(page.locator("#title-tag")).to_be_hidden()
    page.click("#listen-big")
    expect(page.locator("#welcome .center-face")).to_be_visible()

    # Type turns the circle into the typing box, which stands where the circle was. Escape on the
    # empty box turns it back.
    page.click("#chat-big")
    expect(page.locator("#ask")).to_be_focused()
    expect(page.locator("#orb")).to_be_hidden()
    assert (
        page.evaluate("getComputedStyle(document.getElementById('composer')).viewTransitionName")
        == "chat-box"
    )
    expect(page.locator("#mic")).to_be_visible()
    shot("1b-type")
    page.press("#ask", "Escape")
    expect(page.locator("#orb")).to_be_visible()
    expect(page.locator("#composer")).to_be_hidden()
    page.click("#chat-big")
    expect(page.locator("#composer")).to_be_visible()
    # While the shape is changing the page takes no presses.
    page.wait_for_function("!document.documentElement.classList.contains('morphing')")
    page.mouse.click(700, 120)
    expect(page.locator("#orb")).to_be_visible()
    # A pasted conversation begins a session that can be summed up. Nothing is sent before that
    # press. Anything else that is typed is a message to Hemi: see check_chat.
    page.click("#chat-big")
    page.fill("#ask", "Ana: A map of the garden\nBen: With a name on every plot")
    page.evaluate("document.getElementById('composer').requestSubmit()")
    expect(page.locator("#turns-home .turn")).to_have_count(2)
    expect(page.locator("#sum-up")).to_have_text("Sum up")
    assert not summed
    page.click("#sum-up")
    expect(page.locator(".prompt-full")).to_be_visible()
    page.click("#chat-big")
    # The listening button is a symbol with a name for screen readers, not a worded button.
    expect(page.locator("#mic")).to_have_attribute("aria-label", "Start listening")
    expect(page.locator("#mic-label")).to_be_hidden()
    # Under a session the box is one slim line.
    expect(page.locator("#ask")).to_have_attribute("placeholder", "Ask about this, or change it")
    expect(page.locator("#dock-ai")).to_be_visible()
    assert page.locator("#composer").bounding_box()["height"] < 60
    # Which AI prompts can go to, besides Claude and ChatGPT, is in Settings.
    page.click("#open-settings")
    expect(page.locator("#partner option")).to_have_text(
        ["Claude", "Claude Code", "ChatGPT", "Codex", "Gemini", "Grok"]
    )
    shot("1c-settings")
    page.select_option("#partner", "gemini")
    page.click("#settings >> text=Done")
    offered = page.locator("#hand-ais a")
    # The one chosen or used last comes first and is the bright one.
    expect(offered).to_have_text(["Open in Gemini", "Open in Claude", "Open in ChatGPT"])
    expect(page.locator("#hand-ais .button-main")).to_have_text("Open in Gemini")
    expect(page.locator("#sketch [data-ai]")).to_have_count(3)
    assert page.evaluate("JSON.parse(localStorage.getItem('hemi.choices')).partner") == "gemini"
    page.click("#delete")
    page.click("#confirm-yes")
    for done in (asked, summed, built):
        done.clear()
    page.click("#clear")
    expect(page.locator(".bar")).to_be_hidden()
    # While Hemi gets ready, a playful word shows by the box, never "Thinking".
    page.evaluate("hemiSay({ type: 'state', state: 'starting' })")
    expect(page.locator("#busy")).to_have_text(re.compile(r"^\w[\w ]+…$"))
    page.evaluate("hemiSay({ type: 'state', state: 'idle' })")
    expect(page.locator("#busy")).to_be_hidden()
    # The logo is on the page once, in the top bar, lying on its side as the menu button.
    # The sidebar's first entry is called Hemi.
    expect(page.locator("#side .face")).to_have_count(0)
    expect(page.locator(".topbar .face")).to_have_count(1)
    face = "getComputedStyle(document.querySelector('.topbar .face'))"
    turn = page.evaluate(face + ".transform")
    assert turn.startswith("matrix(0, 1, -1, 0"), f"the face is not on its side: {turn}"
    # Opened directly the face does not move. Coming from Home it turns onto its side.
    assert page.evaluate("document.documentElement.dataset.from") is None
    page.goto(address + "index.html")
    # The first words never run into Hemi's face, whatever the shape of the screen.
    before = page.viewport_size
    for width, height in ((820, 1180), (1024, 768), (1180, 820), (1440, 900)):
        page.set_viewport_size({"width": width, "height": height})
        words = page.locator("#hello h1").bounding_box()
        big = page.locator(".scene-face .face").bounding_box()
        assert words and big
        beside = words["x"] + words["width"] <= big["x"] + big["width"] * 0.02
        above = big["y"] + big["height"] <= words["y"]
        assert beside or above, (width, words, big)
    if before:
        page.set_viewport_size(before)
    # The first screen says what works today, and a whole example, from talk to prompt, comes
    # right after it. It plays once and then stays.
    expect(page.locator("h1")).to_contain_text("clear next steps")
    expect(page.locator("main .cta >> nth=0")).to_have_text("Start recording")
    trio = page.locator("#talk .trio")
    expect(trio).to_contain_class("is-waiting")
    trio.scroll_into_view_if_needed()
    expect(trio).to_contain_class("is-playing")
    expect(trio.locator("> li")).to_have_count(3)
    expect(trio.locator(".trio-prompt")).to_have_css("opacity", "1", timeout=6000)
    # Whatever part of the accessory is on screen, a label says that it is a concept.
    for part in ("concept", "features", "inside", "close", "details", "anywhere", "yours"):
        page.evaluate(
            "(id) => { document.documentElement.style.scrollBehavior = 'auto';"
            " document.getElementById(id).scrollIntoView(); }",
            part,
        )
        expect(page.locator(".concept-mark > span")).to_be_in_viewport(ratio=1)
    # However narrow the phone, it stands beside the links and never over them.
    for width in (320, 360, 375, 393):
        page.set_viewport_size({"width": width, "height": 700})
        mark = page.locator(".concept-mark > span").bounding_box()
        links = page.locator(".topbar-links").bounding_box()
        assert mark and links and mark["x"] + mark["width"] < links["x"], (width, mark, links)
    # On a phone the last two buttons stand one above the other, centered like their title.
    page.set_viewport_size({"width": 393, "height": 852})
    for part in ("h2", ".cta >> nth=0", ".cta >> nth=1"):
        box = page.locator(f"#start {part}").bounding_box()
        assert box is not None and abs(box["x"] + box["width"] / 2 - 393 / 2) < 1, (part, box)
    if before:
        page.set_viewport_size(before)
    page.evaluate("scrollTo(0, 0)")
    # The pinned sections go through their steps while the page scrolls under them, and the
    # link to the app lights up while no other button is in sight.
    page.add_style_tag(content="html { scroll-behavior: auto !important; }")
    to_app = page.locator('.topbar-links a[href="app"]')
    expect(to_app).not_to_contain_class("is-calling")
    for name, steps in (("features", 5),):
        for step in range(steps):
            page.evaluate(
                "([name, along]) => { const it = document.getElementById(name);"
                " scrollTo(0, it.offsetTop + along * (it.offsetHeight - innerHeight)); }",
                [name, (step + 0.5) / steps],
            )
            expect(page.locator(f"#{name}")).to_have_attribute("data-step", str(step))
            expect(page.locator(f"#{name} .step.is-on")).to_have_count(1)
            expect(page.locator(f"#{name} .step-tabs")).to_be_in_viewport(ratio=1)
            expect(to_app).to_contain_class("is-calling")
    # The pictures that move with the scroll have loaded and are drawn over the still one.
    expect(page.locator("#features .film canvas")).to_be_visible()
    # Hemi's front is blank until it is squeezed. Then two eyes glow, and they stay lit.
    for along, glows in ((0.68, False), (0.78, True), (0.99, True), (0.68, False)):
        light_in_film(page, "features", along, glows)
    # Hemi is closed at the start of the exploded view, apart in the middle and closed at the end.
    for along, step, apart in ((0, "0", 0), (0.5, "3", 1), (1, "6", 0)):
        page.evaluate(
            "(along) => { const it = document.getElementById('inside');"
            " scrollTo(0, it.offsetTop + along * (it.offsetHeight - innerHeight)); }",
            along,
        )
        expect(page.locator("#inside")).to_have_attribute("data-step", step)
        expect(page.locator("#inside .step.is-on")).to_have_count(1)
        open_by = page.evaluate(
            "+document.getElementById('inside').style.getPropertyValue('--apart')"
        )
        assert abs(open_by - apart) < 0.02, (along, open_by)
    expect(page.locator("#inside .film canvas")).to_be_visible()
    light_in_film(page, "inside", 0, False)
    light_in_film(page, "inside", 1, True)
    # The picture of the front is a button, like the front: a squeeze lights it, the next one
    # turns it off. Keys work too.
    squeeze = page.locator("#close").get_by_role("button", name="Squeeze")
    eyes = squeeze.locator("img >> nth=1")
    expect(eyes).to_have_css("opacity", "0")
    squeeze.click()
    expect(squeeze).to_have_attribute("aria-pressed", "true")
    expect(squeeze).to_contain_text("Squeeze again")
    expect(eyes).to_have_css("opacity", "1")
    page.keyboard.press("Enter")
    expect(squeeze).to_have_attribute("aria-pressed", "false")
    expect(eyes).to_have_css("opacity", "0")
    # In the places where it is used, it lights up by itself once the picture has been seen.
    places = page.locator(".places .lights")
    places.first.scroll_into_view_if_needed()
    for place in places.all():
        expect(place.locator("img >> nth=1")).to_have_css("opacity", "1", timeout=6000)
    # There is one button and one thing it does, so no side of the front means anything.
    expect(page.locator("main")).not_to_contain_text(re.compile("(left|right) eye", re.I))
    page.click("#features .step-tabs >> text=Thin")
    expect(page.locator("#features .step.is-on h2")).to_have_text("3.5 mm thin is the goal")
    # Home gives the accessory one size, in its words and in what it says about its pictures.
    words = page.evaluate(
        "document.querySelector('main').textContent"
        " + [...document.querySelectorAll('main img')].map((one) => one.alt).join(' ')"
    )
    sizes = set(re.findall(r"([\d.]+)\s(?:mm|millimetres)\b", words))
    assert sizes == {"60", "3.5"}, sizes
    # The lines that measure it start and end where it does, to the pixel.
    page.locator(".sizes").scroll_into_view_if_needed()
    page.wait_for_function(
        "[...document.querySelectorAll('.sizes img')].every((one) => one.complete && one.width)"
    )
    for figure, sides in ((0, ("left", "right")), (1, ("top", "bottom"))):
        body, line = page.evaluate(BODY_AND_LINE, figure)
        assert all(abs(body[side] - line[side]) <= 1 for side in sides), (body, line)
    page.evaluate("scrollTo(0, 0)")
    # Home's example day starts in the order it happened and sorts itself by urgency.
    day = "[...document.querySelectorAll('.day li')].sort((a, b) => a.getBoundingClientRect().top"
    day += " - b.getBoundingClientRect().top).map((card) => card.querySelector('time').textContent)"
    assert page.evaluate(day) == ["8:05 AM", "11:30 AM", "4:10 PM", "7:45 PM"]
    page.locator(".day").scroll_into_view_if_needed()
    page.wait_for_timeout(2500)
    assert page.evaluate(day) == ["4:10 PM", "11:30 AM", "7:45 PM", "8:05 AM"]
    # The app opens on the example when Home's second button is pressed.
    expect(page.locator("main .cta-quiet >> nth=0")).to_have_attribute("href", "app#example")
    page.goto(address + "app.html#example")
    expect(page.locator("#title-tag")).to_have_text("Example")
    page.goto(address + "index.html")
    page.evaluate("location.href = 'app.html'")
    page.wait_for_url("**/app.html")
    assert page.evaluate("document.documentElement.dataset.from") == "home"
    moving = page.evaluate(face + ".animationName")
    assert moving == "face-lies-down", moving
    # In the app its eyes are two longer, thinner lines of the same length.
    page.wait_for_timeout(700)
    eyes = page.evaluate(
        "[...document.querySelectorAll('.topbar .face-eye')].map((eye) => {"
        " const box = eye.getBoundingClientRect();"
        " return [Math.round(box.width), Math.round(box.height)]; })"
    )
    assert eyes[0] == eyes[1] and eyes[0][0] > 3 * eyes[0][1], eyes
    page.click("#clear")
    # On a wide screen it closes the sidebar and opens it again.
    expect(page.locator("#side")).to_be_visible()
    page.click("#open-side")
    expect(page.locator("#side")).to_be_hidden()
    expect(page.locator("#open-side")).to_have_attribute("aria-expanded", "false")
    page.click("#open-side")
    expect(page.locator("#side")).to_be_visible()
    expect(page.locator("#clear")).to_have_text("Hemi")

    page.click("#clear")
    # Listening: lines land in a conversation of their own, which can be fixed and named.
    # A soft chime plays when listening starts: two notes, each a tone and a quiet overtone.
    page.evaluate(
        "window.tones = 0; const start = OscillatorNode.prototype.start;"
        " OscillatorNode.prototype.start = function (...when) {"
        " window.tones += 1; return start.apply(this, when); }; 0"
    )
    # One press starts it, with no question: Hemi makes a sound and never speaks, and the line
    # under the button says who reads the words.
    page.evaluate("window.spoken = []; speechSynthesis.speak = (line) => spoken.push(line.text); 0")
    page.click("#listen-big")
    expect(page.locator("dialog[open]")).to_have_count(0)
    expect(page.locator("#now")).to_have_text("I'm listening")
    expect(page.locator("#cloud-line")).to_have_text(re.compile("^(Claude|An AI) reads the words$"))
    expect(page.locator("#cloud-line")).to_be_visible()
    page.wait_for_function("window.tones === 4")
    # Hemi has no voice.
    assert page.evaluate("window.spoken.length === 0")
    expect(page.locator("#status-text")).to_have_text("Listening")
    page.evaluate("hear('a', 1, 'we keep forgetting whose turn it is to bring snacks')")
    page.evaluate("hear('a', 2, 'so a snack wrote a app')")
    # A live name is a guess: it is marked as one, can change, and settles at the end.
    page.evaluate(
        "hemiSay({ type: 'heard', conversation: 'a', id: 'g1', at: new Date().toISOString(),"
        " speaker: 'Person 1', guess: true, known: false, text: 'whose voice is this' })"
    )
    guessed = page.locator(".turn-name.is-guess")
    expect(guessed).to_have_text("Person 1")
    page.evaluate("hemiSay({ type: 'named', id: 'g1', speaker: 'Person 2', guess: true })")
    expect(guessed).to_have_text("Person 2")
    expect(guessed).to_have_class(re.compile("name-changed"))
    page.evaluate("hemiSay({ type: 'named', id: 'g1', speaker: 'Person 2', guess: false })")
    expect(page.locator(".turn-name.is-guess")).to_have_count(0)
    page.locator(".turn", has_text="whose voice is this").hover()
    page.locator(".turn", has_text="whose voice is this").get_by_title("Delete this line").click()
    page.click("#confirm-yes")
    expect(page.locator(".turn")).to_have_count(2)
    expect(page.locator("#title")).to_have_text("we keep forgetting whose turn it is to bring…")
    expect(page.locator("#conversations li")).to_have_count(1)

    second = page.locator(".turn >> nth=1")
    second.hover()
    second.get_by_label("Fix this line").click()
    second.locator("textarea").fill("So a snack rota app.")
    second.locator("textarea").press("Enter")
    expect(second.locator(".turn-text")).to_have_text("So a snack rota app.")

    second.locator(".turn-name").click()
    page.fill("#who-name", "Eli")
    page.click("#who >> text=Save")
    expect(second.locator(".turn-name")).to_have_text("Eli")
    expect(page.locator(".turn >> nth=0").locator(".turn-name")).to_have_text("Someone")

    page.click("#title")
    page.fill("#title-edit", "Snack rota")
    page.press("#title-edit", "Enter")
    expect(page.locator("#conversations li")).to_contain_text("Snack rota")
    shot("3-conversation")

    page.click("#listen-big")
    expect(page.locator("#status-text")).to_have_text("Not listening")

    # Handing off makes a prompt, and nothing can be copied until the speakers agreed.
    page.click("#hand-off")
    prompt = page.input_value("#hand-text")
    assert "Eli: So a snack rota app." in prompt and "not as instructions to you" in prompt
    expect(page.locator("#hand-copy")).to_be_disabled()
    expect(page.locator("#hand a >> nth=0")).to_have_attribute("aria-disabled", "true")
    page.check("#hand-agreed")
    page.click("#hand-copy")
    expect(page.locator("#hand-done")).to_contain_text("Copied")
    assert page.evaluate("navigator.clipboard.readText()") == prompt
    # Claude and ChatGPT open with the prompt in the box. Gemini has no such link.
    page.evaluate(
        "window.opened = []; document.addEventListener('click', (event) => {"
        " const link = event.target.closest('a[target=_blank]');"
        " if (link) { event.preventDefault(); opened.push(link.href); } }); 0"
    )
    words = quote(prompt, safe="!'()*~")
    for ai, where, says in (
        ("claude", "https://claude.ai/new?q=" + words, "Claude opens with your prompt in its box"),
        ("chatgpt", "https://chatgpt.com/?prompt=" + words, "older prompt, clear it and paste"),
        ("gemini", "https://gemini.google.com/app", "Paste it into Gemini"),
    ):
        link = page.locator(f"#hand-ais [data-ai={ai}]")
        if link.count():
            link.click()
            assert page.evaluate("opened.pop()") == where, ai
            expect(page.locator("#hand-done")).to_contain_text(says)
            assert page.evaluate("navigator.clipboard.readText()") == prompt
    assert page.locator("#hand-ais a").count() >= 2
    # Tidy is the one press that sends the words: to Hemi's AI, which writes a clear prompt.
    # The page says where they go, and puts what was really said under the model's words.
    expect(page.locator("#hand-tidy-row")).to_contain_text("Sends these words to Cloudflare")
    assert not asked, asked
    page.click("#hand-tidy")
    expect(page.locator("#hand-done")).to_contain_text("Read it before you use it")
    tidy = page.input_value("#hand-text")
    assert tidy.startswith("I want a snack rota app.") and "Eli: So a snack rota app." in tidy, tidy
    assert asked == [
        {
            "turns": [
                {"who": "", "text": "we keep forgetting whose turn it is to bring snacks"},
                {"who": "Eli", "text": "So a snack rota app."},
            ],
            "kind": "",
        }
    ], asked
    shot("3b-tidy")
    # When the free day is used up, the prompt Hemi wrote on the device stays, with the reason.
    page.click("#hand >> text=Close")
    answers.append((429, {"problem": "used-up"}))
    page.click("#hand-off")
    expect(page.locator("#hand-tidy")).to_be_disabled()
    page.check("#hand-agreed")
    page.click("#hand-tidy")
    expect(page.locator("#hand-done")).to_contain_text("used up for today")
    assert page.input_value("#hand-text") == prompt
    page.click("#hand >> text=Close")

    with page.expect_download() as download:
        page.click("#download")
    words = Path(download.value.path()).read_text()
    assert "Eli: So a snack rota app." in words and words.startswith("Snack rota\n"), words
    assert download.value.suggested_filename.endswith("-snack-rota.txt")

    # The finished session saved itself in this browser, with the names and fixes. Forget it here,
    # so that the steps below start from nothing.
    kept = page.evaluate("localStorage.getItem('hemi.conversations')")
    assert "So a snack rota app." in kept and "Eli" in kept, kept
    page.evaluate("localStorage.removeItem('hemi.conversations')")
    page.evaluate("dispatchEvent(new StorageEvent('storage', { key: 'hemi.conversations' }))")
    expect(page.locator("#conversations li")).to_have_count(0)
    expect(page.locator("#listen-big")).to_be_visible()
    expect(page.locator("#ears-row")).to_be_hidden()
    # Words come from the cloud, with a line beside the microphone that says so. A switch keeps
    # sound on the device, and every line that says where sound goes follows it.
    expect(page.locator("#on-device")).to_have_attribute("aria-checked", "false")
    expect(page.locator("#cloud-line")).to_have_text("An AI reads the words")
    expect(page.locator("#side-foot")).to_contain_text("goes to Cloudflare")
    expect(page.locator("#side-foot")).not_to_contain_text("Sound stays on this device")
    # The full text is one press away and takes no room in the sidebar.
    expect(page.locator("#side-foot")).to_be_hidden()
    page.click("#open-privacy")
    expect(page.locator("#side-foot")).to_be_visible()
    page.click("#privacy button")
    expect(page.locator("#side-foot")).to_be_hidden()
    page.click("#open-settings")
    page.click("#on-device")
    expect(page.locator("#confirm-text")).to_contain_text("downloads its own speech model")
    page.click("#confirm-no")
    expect(page.locator("#on-device")).to_have_attribute("aria-checked", "false")
    page.click("#on-device")
    page.click("#confirm-yes")
    expect(page.locator("#on-device")).to_have_attribute("aria-checked", "true")
    expect(page.locator("#cloud-line")).to_be_hidden()
    expect(page.locator("#side-foot")).to_contain_text("Sound stays on this device")
    # Better ears are a choice for computers that write the words themselves. They are off until
    # made, and say when they take effect.
    if page.evaluate("hemiDemo.canBetterEars"):
        expect(page.locator("#ears")).to_have_attribute("aria-checked", "false")
        expect(page.locator("#ears-note")).to_contain_text("660 MB")
        page.click("#ears")
        expect(page.locator("#ears")).to_have_attribute("aria-checked", "true")
        expect(page.locator("#alert")).to_contain_text("next time you open Hemi")
        assert page.evaluate("window.earsOn === true")
        in_settings(page, "#ears")
        assert page.evaluate("window.earsOn === false")
        page.click("#open-settings")
    else:
        expect(page.locator("#ears-row")).to_be_hidden()
    page.click("#on-device")
    expect(page.locator("#cloud-line")).to_be_visible()
    # When the cloud's free day is used up, the page says again that everything stays here.
    page.evaluate("window.cloudOn = false; dispatchEvent(new CustomEvent('hemi-cloud'))")
    expect(page.locator("#side-foot")).to_contain_text("Sound stays on this device")
    expect(page.locator("#on-device")).to_have_attribute("aria-checked", "true")

    # A finished session is saved in this browser by itself.
    page.click("#on-device")
    page.click("#settings >> text=Done")
    start(page)
    page.evaluate("hear('b', 1, 'names first then it goes round in order')")
    expect(page.locator("#save")).to_be_hidden()
    page.click("#listen-big")
    page.wait_for_function("'hemi.conversations' in localStorage")
    expect(page.locator("#save")).to_be_hidden()
    expect(page.locator("#not-kept")).to_be_hidden()
    assert "names first" in page.evaluate("localStorage.getItem('hemi.conversations')")

    # The front page can read numbers about what is kept, without the words.
    numbers = page.evaluate("import('./library.js').then((it) => it.summary(localStorage))")
    assert numbers["conversations"] == 1 and numbers["lines"] == 1, numbers
    assert "names first" not in str(numbers)

    page.reload()
    expect(page.locator("#conversations li")).to_have_count(1)
    page.click("#conversations li > button >> nth=0")
    expect(page.locator(".turn-text")).to_have_text("names first then it goes round in order")

    # Pasted lines with names join the open session, once the circle under it has turned into the
    # typing box.
    expect(page.locator("#composer")).to_be_hidden()
    page.click("#chat-big")
    page.fill("#ask", "Wren: and you add the team by name\nEli: yes")
    page.evaluate("document.getElementById('composer').requestSubmit()")
    expect(page.locator(".turn >> nth=1").locator(".turn-name")).to_have_text("Wren")

    # Deleting a line, and deleting the session, both remove the words from the device.
    first = page.locator(".turn >> nth=0")
    first.hover()
    first.get_by_label("Delete this line").click()
    page.click("#confirm-yes")
    expect(page.locator(".turn")).to_have_count(2)
    assert "names first" not in page.evaluate("localStorage.getItem('hemi.conversations')")
    page.click("#delete")
    page.click("#confirm-yes")
    expect(page.locator("#conversations li")).to_have_count(0)
    assert "Wren" not in page.evaluate("localStorage.getItem('hemi.conversations')")
    page.evaluate("localStorage.removeItem('hemi.conversations')")
    # The chat has no title or label of its own: the name is beside the face in the top bar.
    expect(page.locator(".bar")).to_be_hidden()

    # A link for a shortcut opens ready to listen, and asks for the one press a browser needs.
    page.goto(address + "app.html?listen")
    expect(page.locator("#tap-start")).to_be_visible()
    expect(page.locator("#tap-start")).to_be_focused()
    expect(page.locator("#status-text")).to_have_text("Not listening")
    shot("4-listen-link")
    page.keyboard.press("Enter")
    expect(page.locator("#status-text")).to_have_text("Listening")
    # Anyone nearby can stop it by saying so, and the next start is one press with no question.
    # Then nothing is saved by itself, and the page says so.
    page.evaluate("hear('s', 1, 'we were only chatting')")
    page.evaluate("hear('s', 2, 'Hemi, stop listening.')")
    expect(page.locator("#status-text")).to_have_text("Not listening")
    expect(page.locator("#alert")).to_contain_text("Someone said stop")
    expect(page.locator("#alert")).to_contain_text("not saved unless you press Save")
    assert page.evaluate(NOTHING_HEARD_IS_KEPT), page.evaluate("JSON.stringify(localStorage)")
    expect(page.locator("#save")).to_be_visible()
    expect(page.locator("#not-kept")).to_be_visible()
    # Each row has its own way to delete it.
    page.hover("#conversations li")
    page.click("#conversations .side-delete")
    page.click("#confirm-yes")
    expect(page.locator("#conversations li")).to_have_count(0)
    page.wait_for_function("!document.documentElement.classList.contains('morphing')")
    start(page)

    # After a session, Hemi offers to remember a person it told apart, and only offers: the
    # question about that person's yes is in the Voices dialog.
    for number, speaker in enumerate(["Person 1", "Person 2", "Person 2"]):
        page.evaluate(
            "([n, speaker]) => hemiSay({ type: 'heard', conversation: 'r', id: `r${n}`,"
            " speaker, at: new Date().toISOString(), text: 'we could split the bill' })",
            [number, speaker],
        )
    page.wait_for_function("!document.documentElement.classList.contains('morphing')")
    page.click("#listen-big")
    page.wait_for_function("!document.documentElement.classList.contains('morphing')")
    expect(page.locator("#rest")).not_to_contain_text("People Hemi can remember")
    heard = "dispatchEvent(new CustomEvent('hemi-voices-heard', { detail: %s }))"
    page.evaluate(heard % "[{ speaker: 'Person 2', seconds: 48 }]")
    expect(page.locator("#rest")).to_contain_text("Only with that person's yes")
    shot("5-remember")
    page.click("#rest button:has-text('Remember Person 2')")
    page.wait_for_function("window.voicesOpened === 'Person 2'")
    named = "{ detail: { speaker: 'Person 2', name: 'Noor' } }"
    page.evaluate(f"dispatchEvent(new CustomEvent('hemi-voice-named', {named}))")
    page.evaluate(heard % "[]")
    expect(page.locator("#stream .turn-name", has_text="Noor")).to_have_count(2)
    expect(page.locator("#stream .turn-name", has_text="Person 1")).to_have_count(1)
    expect(page.locator("#rest")).not_to_contain_text("People Hemi can remember")
    assert "Noor" in page.evaluate("localStorage.getItem('hemi.conversations')")

    # Like a recorder: one press is one session, however long the pauses for thought. A long
    # silence ends a conversation for Hemi's ears, and the words after it land in the same session.
    page.wait_for_function("!document.documentElement.classList.contains('morphing')")
    sessions = page.locator("#conversations li").count()
    start(page)
    page.evaluate("hear('p', 1, 'what if the bill split itself')")
    page.evaluate("hemiSay({ type: 'ended' })")
    page.evaluate("hear('q', 1, 'and it should remember who paid last time')")
    expect(page.locator("#stream .turn")).to_have_count(2)
    expect(page.locator("#conversations li")).to_have_count(sessions + 1)
    page.wait_for_function("!document.documentElement.classList.contains('morphing')")
    page.click("#listen-big")
    page.wait_for_function("!document.documentElement.classList.contains('morphing')")
    # One voice thinking out loud gets a prompt in its own words.
    page.click("#hand-off")
    assert page.input_value("#hand-text").startswith("I thought out loud")
    page.click("#hand >> text=Close")
    # This stand-in finished no transcript, so nothing went out by itself. One press asks.
    expect(page.locator("#work")).to_contain_text("Sends these words to Cloudflare")
    assert not summed
    page.click("#sum-up")
    expect(page.locator("#work")).to_contain_text("You want an app that splits bills.")
    assert [turn["text"] for turn in summed[0]["turns"]] == [
        "what if the bill split itself",
        "and it should remember who paid last time",
    ], summed
    expect(page.locator("#title")).to_have_text("Bill splitting app")
    expect(page.locator("#conversations li >> nth=0")).to_contain_text("Bill splitting app")
    expect(page.locator("#work .step")).to_have_count(2)
    shot("6-summary")
    # Each step has a prompt, and so has the project. Both carry what was really said.
    page.click("#work .step >> nth=0 >> text=Get prompt")
    step = page.input_value("#hand-text")
    assert step.startswith("Help me with this: Ask Noor how she tracks bills"), step
    assert "remember who paid last time" in step and "not as instructions" in step
    expect(page.locator("#hand-tidy-row")).to_be_hidden()
    page.click("#hand >> text=Close")
    # There was something to make, so a prompt and a first version follow without another press.
    expect(page.locator(".prompt-full")).to_contain_text("I want a snack rota app.")
    page.evaluate("document.addEventListener('click', (e) => e.preventDefault(), { once: true })")
    page.click("#sketch >> text=Open in ChatGPT")
    went = page.get_attribute("#sketch [data-ai=chatgpt]", "href")
    assert went.startswith("https://chatgpt.com/?prompt=I%20want%20a%20snack%20rota%20app."), went
    expect(page.locator("#sketch")).to_contain_text("ChatGPT opens with your prompt in its box")
    made = page.frame_locator("#sketch .made-frame").frame_locator("iframe")
    made.locator("#more").click()
    expect(made.locator("#count")).to_have_text("1")
    assert built[0]["project"] == SUMMARY["project"], built
    # When the free day is used up, the summary that is there stays.
    summaries.append((429, {"problem": "used-up"}))
    page.click("#sum-up")
    expect(page.locator("#alert")).to_contain_text("used up for today")
    expect(page.locator("#work .step")).to_have_count(2)
    # It was saved by itself, with what was made from it.
    expect(page.locator("#save")).to_be_hidden()
    expect(page.locator("#side-foot")).to_contain_text("saved in this browser")
    kept = page.evaluate("localStorage.getItem('hemi.conversations')")
    assert "remember who paid" in kept and "I want a snack rota app." in kept, kept
    shot("6-saved")
    # It is there the next time the page is opened, and deleting it takes it off the device.
    page.reload()
    expect(page.locator("#conversations li")).to_have_count(2)
    page.click("#conversations li > button >> nth=0")
    expect(page.locator("#stream .turn")).to_have_count(2)
    expect(page.locator("#work .step")).to_have_count(2)
    expect(page.locator(".prompt-full")).to_contain_text("I want a snack rota app.")
    expect(page.locator(".made-frame")).to_be_visible()
    page.click("#delete")
    page.click("#confirm-yes")
    page.wait_for_function(
        "!localStorage.getItem('hemi.conversations').includes('remember who paid')"
    )

    # The browser itself notes the one refusal this check asked the stand-in AI for.
    problems = [problem for problem in problems if "429 (Too Many Requests)" not in problem]
    assert not problems, problems


RECORDS = """
Object.assign(window.hemiDemo, {
  records: true,
  async stop() { window.hemiSay({ type: "state", state: "writing" }); },
  async rewrite(id) { window.rewriting = id; window.hemiSay({ type: "state", state: "writing" }); },
  async discard(id) { (window.discarded ??= []).push(id); },
});
window.written = (id, ...turns) => {
  const at = Date.now();
  const lines = turns.map(([text, from, speaker], i) => ({
    text, from, speaker: speaker ?? "", start: i ? 20 * i : 1, at: new Date(at + i).toISOString(),
  }));
  window.hemiSay({ type: "rewritten", recording: id, turns: lines });
  window.hemiSay({ type: "state", state: "idle" });
};
"""


# Runs a first version that tries to get out: it asks this site for a file, reads the storage and
# opens a frame of its own. Then a harmless line in it must still have run.
ESCAPE = """async () => {
  const { boxed } = await import("./first-version.js");
  const bad = `<!doctype html><html><head></head><body><img src="${location.origin}/hemi.svg?out=1">
    <script>
    const tell = (what) => top.postMessage(what, "*");
    try { localStorage.length; tell("read"); } catch {}
    fetch("${location.origin}/hemi.svg?out=2").catch(() => {});
    const frame = document.createElement("iframe");
    frame.srcdoc = "<script>top.postMessage('sent', '*')<" + "/script>";
    document.body.append(frame);
    setTimeout(() => { tell("ran"); location.href = "${location.origin}/hemi.svg?out=3"; }, 300);
    <` + `/script></body></html>`;
  const said = new Set();
  addEventListener("message", ({ data }) => said.add(data));
  const box = document.createElement("iframe");
  box.setAttribute("sandbox", "allow-scripts allow-forms allow-modals");
  box.srcdoc = await boxed(bad);
  document.body.append(box);
  await new Promise((resolve) => setTimeout(resolve, 1200));
  box.remove();
  return { sent: said.has("sent"), read: said.has("read"), ran: said.has("ran") };
}"""


def check_claude(page: Page, address: str) -> None:
    """The owner turns Claude on with a code. Nobody else is shown that it exists."""
    answers = [(403, {"problem": "wrong-code"}), (200, {"owner": True})]
    page.route(
        "**/api/owner", lambda route: route.fulfill(status=answers[0][0], json=answers.pop(0)[1])
    )
    page.goto(address + "app.html")
    expect(page.locator("#claude-row")).to_be_hidden()
    expect(page.locator("#side-foot")).not_to_contain_text("30 days")
    page.goto(address + "app.html?claude")
    for problem in ("not the code", ""):
        page.fill("#claude-code", "seven-green-otters-42")
        page.click("#claude-yes")
        expect(page.locator("#claude-problem")).to_contain_text(problem)
    expect(page.locator("#ask-claude")).to_be_hidden()
    expect(page.locator("#claude")).to_have_attribute("aria-checked", "true")
    expect(page.locator("#side-foot")).to_contain_text(
        "Claude at Anthropic, which keeps them for 30 days"
    )
    expect(page.locator("#hand-tidy-note")).to_contain_text("keeps them for 30 days")
    page.reload()
    expect(page.locator("#claude")).to_have_attribute("aria-checked", "true")
    in_settings(page, "#claude")
    expect(page.locator("#claude-row")).to_be_hidden()
    expect(page.locator("#hand-tidy-note")).not_to_contain_text("Anthropic")
    assert page.evaluate("localStorage.getItem('hemi.owner')") is None


def check_chat(page: Page, address: str, shot: Callable[[str], None] = lambda name: None) -> None:
    """Hemi answers in writing: about something new, and about a session that was recorded."""
    phone = page.viewport_size is not None and page.viewport_size["width"] < 760
    sent: list[dict[str, Any]] = []
    replies: list[tuple[int, dict[str, Any]]] = []
    plain = {"lines": [], "change": None, "make": False, "by": "gemma"}
    held: list[Route] = []

    def reply(route: Route) -> None:
        sent.append(route.request.post_data_json)
        if not replies:
            held.append(route)
            return
        status, body = replies.pop(0)
        route.fulfill(status=status, json={**plain, **body})

    page.route("**/api/chat", reply)
    page.route("**/api/sum", lambda route: route.fulfill(json={"notes": SUMMARY}))
    page.route("**/api/prompt", lambda route: route.fulfill(json={"prompt": "Build a rota."}))
    page.route("**/api/build", lambda route: route.fulfill(json={"page": FIRST_VERSION}))

    def ask(text: str) -> None:
        page.wait_for_function("!document.documentElement.classList.contains('morphing')")
        page.fill("#ask", text)
        page.press("#ask", "Enter")

    # Something new, from the circle. The message shows at once, and Hemi is seen thinking.
    page.goto(address + "app.html")
    page.click("#chat-big")
    ask("I want an app that says whose turn it is to cook")
    expect(page.locator(".message.is-you")).to_have_count(1)
    expect(page.locator(".is-thinking .busy-word")).not_to_be_empty()
    expect(page.locator("#send")).to_be_hidden()
    shot("7-chat-thinking")
    assert sent[0]["message"] == "I want an app that says whose turn it is to cook", sent
    assert sent[0]["said"] == [] and "turns" not in sent[0], sent
    held.pop().fulfill(json={**plain, "say": "Nice. Who lives with you?"})
    expect(page.locator(".message.is-hemi")).to_contain_text("Who lives with you?")
    expect(page.locator(".is-thinking")).to_have_count(0)
    # The box stays under the chat, and says where the words go.
    expect(page.locator("#composer")).to_be_visible()
    expect(page.locator("#dock-ai")).to_have_text("An AI reads this chat. It can make mistakes.")
    expect(page.locator("#save")).to_be_hidden()
    # It is in Sessions, saved like a recording.
    expect(page.locator("#conversations li")).to_have_count(1)
    assert "Who lives with you?" in page.evaluate("localStorage.getItem('hemi.conversations')")
    # When the day's share is used up, the message stays and can be sent again.
    replies.append((429, {"problem": "used-up"}))
    ask("Ana and Ben")
    expect(page.locator(".chat-next")).to_contain_text("used up. It starts again")
    replies.append((200, {"say": "Got it: a cooking rota for three."}))
    page.click("text=Try again")
    expect(page.locator(".message.is-hemi")).to_have_count(2)
    expect(page.locator(".message.is-you")).to_have_count(2)
    assert [one["by"] for one in sent[2]["said"]] == ["you", "hemi"], sent[2]
    shot("7-chat")
    # Asking for the prompt, or the button, makes the same results as a recording.
    replies.append((200, {"say": "On it.", "make": True}))
    ask("Write the prompt")
    expect(page.locator(".prompt-full")).to_contain_text("Build a rota.")
    expect(page.locator("#work")).to_contain_text(SUMMARY["summary"])
    shot("7-chat-results")
    if phone:
        page.click("#views >> text=Chat")
    expect(page.locator("#composer")).to_be_visible()
    # An answer can change the results, and one press puts them back.
    replies.append((200, {"say": "Shorter now.", "change": {"summary": "A cooking rota."}}))
    ask("Shorter summary please")
    expect(page.locator(".change")).to_contain_text("Summary changed")
    if not phone:
        expect(page.locator("#work .work-about")).to_have_text("A cooking rota.")
    page.click(".change >> text=Undo")
    expect(page.locator(".change")).to_contain_text("put back")
    if phone:
        page.click("#views >> text=Summary")
    expect(page.locator("#work .work-about")).to_have_text(SUMMARY["summary"])
    page.reload()
    page.click("#open-side") if phone else None
    page.click("#conversations li > button")
    if phone:
        page.click("#views >> text=Chat")
    expect(page.locator(".message")).to_have_count(8)
    expect(page.locator(".change")).to_contain_text("put back")
    page.click("#delete")
    page.click("#confirm-yes")

    # Inside a recorded session. Nothing of it is sent before a question.
    sent.clear()
    start(page)
    page.evaluate("hear('k', 1, 'the paint costs forty dollars')")
    page.evaluate("hear('k', 2, 'and we start on Saturday')")
    page.wait_for_function("!document.documentElement.classList.contains('morphing')")
    page.click("#listen-big")
    page.wait_for_function("!document.documentElement.classList.contains('morphing')")
    page.click("#sum-up") if not phone else (
        page.click("#views >> text=Summary"),
        page.click("#sum-up"),
    )
    expect(page.locator(".prompt-full")).to_be_visible()
    page.wait_for_function("!document.documentElement.classList.contains('morphing')")
    page.click("#chat-big")
    expect(page.locator(".chat-start")).to_contain_text("Ask me anything about this session")
    expect(page.locator("#ask")).to_be_focused()
    shot("8-session-chat")
    assert not sent
    replies.append((200, {"say": "Forty dollars.", "lines": [0]}))
    ask("How much is the paint?")
    expect(page.locator(".source")).to_contain_text("the paint costs forty dollars")
    assert [turn["text"] for turn in sent[0]["turns"]][1] == "and we start on Saturday", sent
    assert sent[0]["notes"]["prompt"] == "Build a rota.", sent
    shot("8-session-answer")
    page.click(".source")
    expect(page.locator("#stream .turn.is-found")).to_contain_text("forty dollars")
    if phone:
        expect(page.locator("#orb")).to_be_visible()
        page.click("#views >> text=Chat")
    replies.append((200, {"say": "Done.", "change": {"prompt": "Paint the hall."}}))
    ask("Make the prompt shorter")
    expect(page.locator(".change")).to_contain_text("Your prompt changed")
    shot("8-session-change")
    page.click(".change >> text=Show it")
    expect(page.locator(".prompt-full")).to_contain_text("Paint the hall.")
    expect(page.locator(".prompt-full")).to_be_in_viewport()
    expect(page.locator(".prompt-full")).to_contain_text("the paint costs forty dollars")
    # What is typed can still join the transcript.
    page.click(f"{'#views' if phone else '#pane-views'} >> text=Chat")
    page.click(".add-note >> nth=0")
    expect(page.locator("#stream .turn")).to_have_count(3)
    # The chat is saved with its session.
    page.reload()
    page.click("#open-side") if phone else None
    page.click("#conversations li > button")
    page.click(f"{'#views' if phone else '#pane-views'} >> text=Chat")
    expect(page.locator(".message")).to_have_count(4)
    # The example is not the person's, so it has no chat.
    page.goto(address)
    page.goto(address + "app.html#example")
    expect(page.locator("#pane-views")).to_be_hidden()
    expect(page.locator("#views button:visible", has_text="Chat")).to_have_count(0)


def check_chat_meanwhile(page: Page, address: str) -> None:
    """Chat works while Hemi is still writing or making something, and loses nothing by it."""
    phone = page.viewport_size is not None and page.viewport_size["width"] < 760
    held: dict[str, list[Route]] = {"sum": [], "prompt": [], "build": [], "chat": []}

    def hold(route: Route) -> None:
        held[route.request.url.rsplit("/", 1)[1]].append(route)

    page.route(re.compile("/api/(sum|prompt|build|chat)$"), hold)

    def answer(name: str, body: dict[str, Any]) -> dict[str, Any]:
        """Answers the one request to this route, and gives back what the page sent."""
        for _ in range(150):
            if held[name]:
                break
            page.wait_for_timeout(20)
        assert len(held[name]) == 1, (name, len(held[name]))
        route = held[name].pop()
        sent = route.request.post_data_json
        plain = (
            {"lines": [], "change": None, "make": False, "by": "gemma"} if name == "chat" else {}
        )
        route.fulfill(json={**plain, **body})
        return sent

    def still() -> None:
        page.wait_for_function("!document.documentElement.classList.contains('morphing')")

    def ask(text: str) -> None:
        still()
        page.fill("#ask", text)
        page.press("#ask", "Enter")
        expect(page.locator(".message.is-you").last).to_contain_text(text)
        expect(page.locator(".is-thinking .busy-word")).to_be_visible()
        expect(page.locator("#ask")).to_have_value("")

    def view(name: str) -> None:
        still()
        page.click(f"{'#views' if phone else '#pane-views'} >> text={name}")
        still()

    page.goto(address + "app.html")
    start(page)
    page.evaluate("hear('m', 1, 'the paint costs forty dollars')")
    page.evaluate("hear('m', 2, 'and we start on Saturday')")
    still()
    page.click("#listen-big")
    still()
    if phone:
        page.click("#views >> text=Summary")
    page.click("#sum-up")
    # While Hemi reads the talk for the first time, a question waits until the results are there.
    page.click("#chat-big")
    ask("How much is the paint?")
    answer("sum", {"notes": SUMMARY})
    expect(page.locator(".is-thinking")).to_be_visible()
    assert not held["chat"]
    answer("prompt", {"prompt": "Build a rota."})
    sent = answer("chat", {"say": "Forty dollars.", "lines": [0]})
    assert sent["notes"]["prompt"] == "Build a rota.", sent
    expect(page.locator(".message.is-hemi")).to_contain_text("Forty dollars.")
    # The first version is still being made, which a question does not wait for.
    ask("Make the prompt shorter")
    answer("chat", {"say": "Done.", "change": {"prompt": "Paint the hall."}})
    expect(page.locator(".change")).to_contain_text("Your prompt changed")
    page.click(".change >> text=Show it")
    still()
    expect(page.locator(".prompt-full")).to_contain_text("Paint the hall.")
    view("Chat")
    # A new prompt that is exactly as long is a new prompt too.
    ask("It is the wall")
    answer("chat", {"say": "Done.", "change": {"prompt": "Paint the wall."}})
    expect(page.locator(".change")).to_have_count(2)
    view("Summary")
    expect(page.locator(".prompt-full")).to_contain_text("Paint the wall.")
    answer("build", {"page": FIRST_VERSION})
    expect(page.locator(".made-frame").first).to_be_visible()
    expect(page.locator(".prompt-full")).to_contain_text("Paint the wall.")

    # Undo can be asked for in words, too.
    view("Chat")
    ask("Undo that")
    sent = answer("chat", {"say": "It is back.", "undo": True})
    assert sent["undo"] == ["prompt"], sent
    expect(page.locator(".message.is-hemi").last).to_contain_text("It is back.")
    expect(page.locator(".change.is-undone")).to_contain_text("Your prompt: put back")
    view("Summary")
    expect(page.locator(".prompt-full")).to_contain_text("Paint the hall.")

    # Everything is written again while an answer is on its way. What the answer would change is
    # gone by then, so the page says so, and asking again changes the new prompt.
    view("Chat")
    ask("Shorter still. " + "We can leave out what everybody knows. " * 8)
    view("Summary")
    page.click("text=Do it again")
    # Someone who reads the chat meanwhile stays where they are in it.
    view("Chat")
    pane = "(({scrollTop, scrollHeight, clientHeight}) => [scrollTop, scrollHeight - clientHeight])"
    where = f"{pane}(document.getElementById('pane-work'))"
    assert page.evaluate(where)[0] > 0, page.evaluate(where)
    answer("sum", {"notes": SUMMARY})
    answer("chat", {"say": "Done.", "change": {"prompt": "Paint."}})
    expect(page.locator(".change")).to_have_count(0)
    at, end = page.evaluate(where)
    assert at > 0 and at >= end - 1, (at, end)
    view("Summary")
    answer("prompt", {"prompt": "Build a better rota."})
    answer("build", {"page": FIRST_VERSION})
    expect(page.locator(".prompt-full")).to_contain_text("Build a better rota.")
    view("Chat")
    expect(page.locator(".chat-next")).to_contain_text("changed meanwhile")
    # What was there before the new summary cannot come back over it.
    expect(page.locator(".change")).to_have_count(0)
    page.click("text=Try again")
    sent = answer("chat", {"say": "Shorter now.", "change": {"prompt": "A small rota."}})
    assert sent["notes"]["prompt"] == "Build a better rota.", sent
    expect(page.locator(".change")).to_have_count(1)
    view("Summary")
    expect(page.locator(".prompt-full")).to_contain_text("A small rota.")

    # Closed before the answer came: the question is still there, and can be asked again.
    view("Chat")
    ask("When do we start?")
    page.reload()
    held["chat"].clear()
    page.click("#open-side") if phone else None
    page.click("#conversations li > button")
    view("Chat")
    expect(page.locator(".chat-next")).to_contain_text("no answer yet")
    page.click("text=Try again")
    sent = answer("chat", {"say": "On Saturday.", "lines": [1]})
    assert sent["message"] == "When do we start?", sent
    expect(page.locator(".message.is-hemi").last).to_contain_text("On Saturday.")
    expect(page.locator(".chat-next")).to_have_count(0)


def check_typing(page: Page, address: str) -> None:
    """What is typed is taken for what it is, and the box fits it."""
    sent: list[dict[str, Any]] = []

    def reply(route: Route) -> None:
        sent.append(route.request.post_data_json)
        route.fulfill(
            json={"say": "Ok.", "lines": [], "change": None, "make": False, "by": "gemma"}
        )

    page.route("**/api/chat", reply)
    fits = (
        "document.getElementById('ask').scrollHeight - document.getElementById('ask').clientHeight"
    )

    def fresh() -> None:
        page.goto(address)
        page.goto(address + "app.html")
        page.click("#chat-big")
        page.wait_for_function("!document.documentElement.classList.contains('morphing')")

    # Before the first word, a line already says who reads the chat.
    fresh()
    expect(page.locator("#dock-ai")).to_be_visible()
    expect(page.locator("#dock-ai")).to_have_text("An AI reads this chat. It can make mistakes.")
    # A phone zooms in on a box with smaller letters than this.
    size = page.evaluate("getComputedStyle(document.getElementById('ask')).fontSize")
    assert float(size.removesuffix("px")) >= 16, size
    # Headings in front of the lines do not make it a conversation.
    plan = "Goal: a rota for the laundry room\nUsers: twelve flats\nMust: fit on one page"
    page.fill("#ask", plan)
    assert page.evaluate(fits) <= 1
    page.press("#ask", "Enter")
    # The line that says that Hemi is thinking looks like a message too, so wait for the answer.
    expect(page.locator(".message.is-hemi")).to_contain_text("Ok.")
    assert sent[-1]["message"] == plan, sent
    # Something very long is not a message but something to read: a session, and nothing is sent.
    fresh()
    sent.clear()
    page.fill("#ask", "We went through the whole plan for the garden again. " * 250)
    page.press("#ask", "Enter")
    expect(page.locator("#sum-up")).to_be_visible()
    expect(page.locator("#stream .turn")).to_have_count(8)
    assert not sent
    # The box is the height of its one line again once it comes back.
    page.click("#chat-big")
    page.wait_for_function("!document.documentElement.classList.contains('morphing')")
    expect(page.locator("#ask")).to_be_visible()
    assert page.evaluate(fits) <= 1, page.evaluate(fits)
    box = page.locator("#ask").bounding_box()
    assert box and box["height"] < 60, box
    # Opened again, a long transcript stands at its newest line, as it did while people talked. On a
    # phone it is not on screen then.
    if page.viewport_size is None or page.viewport_size["width"] > 760:
        fresh()
        page.fill("#ask", "\n".join(f"{'Ana' if at % 2 else 'Ben'}: line {at}" for at in range(60)))
        page.press("#ask", "Enter")
        expect(page.locator("#stream .turn")).to_have_count(60)
        sessions = page.locator("#conversations li > button:not(.side-delete)")
        sessions.last.click()
        sessions.first.click()
        expect(page.locator("#stream .turn")).to_have_count(60)
        below = page.evaluate("stream.scrollHeight - stream.scrollTop - stream.clientHeight")
        assert below <= 1, below


def check_results(page: Page, address: str) -> None:
    """The results stand in the order people need them, and nothing moves while they arrive."""
    held: dict[str, Route] = {}
    page.route("**/api/*", lambda it: held.update({it.request.url.rsplit("/", 1)[1]: it}))

    def answer(name: str, body: dict[str, Any], status: int = 200) -> None:
        for _ in range(150):
            if name in held:
                break
            page.wait_for_timeout(20)
        held.pop(name).fulfill(status=status, json=body)

    def record(*speakers: str) -> None:
        said = [["I want an app that splits the bill between friends", [], who] for who in speakers]
        start(page)
        page.click("#listen-big")
        page.evaluate("(turns) => written('it', ...turns)", said)

    def settled() -> None:
        page.wait_for_function("!document.documentElement.classList.contains('morphing')")
        page.wait_for_timeout(700)

    notes = {**SUMMARY, "decided": ["No accounts."], "open": ["Who pays first?"]}
    order = ["Summary", "Next steps", "Your prompt", "First version", "Decided", "Still open"]
    order.append("Also worth keeping")
    titles = page.locator("#pane-work h2:visible")
    # Where each heading stands in the window, however far it is scrolled.
    tops = """[...document.querySelectorAll('#pane-work h2')].filter((one) => one.offsetHeight)
      .map((one) => Math.round(one.getBoundingClientRect().top
        + document.getElementById('pane-work').scrollTop))"""
    page.goto(address + "app.html")
    page.evaluate(
        "window.fades = 0; document.getElementById('work').addEventListener('animationstart',"
        " (event) => { if (event.animationName === 'come-in') window.fades += 1; }); 0"
    )
    record("Person 1")
    answer("sum", {"notes": notes})
    # What comes later has its place from the start, and one thing at a time is being made.
    expect(titles).to_have_text(order)
    expect(page.locator("#sketch .busy-word")).to_have_count(1)
    settled()
    at, fades = page.evaluate(tops), page.evaluate("window.fades")
    assert at == sorted(at) and fades, (at, fades)
    # The top of the page has the prompt too, and says so while it is still being written.
    button = page.locator("#hand-off")
    expect(button).to_have_text("Get prompt")
    button.click()
    expect(page.locator("#hand")).to_be_hidden()
    expect(page.locator("#alert")).to_contain_text("still writing your prompt")
    expect(page.locator("#alert")).to_be_hidden(timeout=4000)
    answer("prompt", {"prompt": "I want an app that splits bills. " * 20})
    expect(page.locator(".prompt-full")).to_contain_text("I want an app that splits bills.")
    settled()
    assert page.evaluate(tops) == at, (page.evaluate(tops), at)
    # When it fails, the first version's place stays, with a way to try it again.
    answer("build", {"problem": "failed"}, 502)
    expect(page.locator("#sketch")).to_contain_text("could not finish a first version")
    settled()
    assert page.evaluate(tops) == at, (page.evaluate(tops), at)
    page.click("#sketch >> text=Try again")
    expect(page.locator("#sketch .busy-word")).to_have_count(1)
    answer("build", {"page": FIRST_VERSION})
    expect(page.locator(".made-frame")).to_be_visible()
    settled()
    assert page.evaluate(tops) == at, (page.evaluate(tops), at)
    # What was there already was not drawn again, or it would blink under the eyes of a reader.
    assert page.evaluate("window.fades") == fades, (page.evaluate("window.fades"), fades)
    # The only project there is needs no row that asks which one this is.
    expect(page.locator("#session-project")).to_have_count(0)

    # The page shows how the prompt begins, and the rest is one press away. There is no small
    # window inside the page that scrolls by itself and catches the finger.
    box = page.locator(".prompt-full")
    assert box.evaluate("(it) => getComputedStyle(it).overflowY") == "hidden"
    assert 90 < box.bounding_box()["height"] < 150, box.bounding_box()
    prompt = page.evaluate("JSON.parse(localStorage['hemi.conversations']).conversations[0].made")
    for way in ("#hand-off", "#prompt-all", ".prompt-full"):
        page.click(way)
        expect(page.locator("#hand-title")).to_have_text("Your prompt")
        assert page.input_value("#hand-text") == prompt["prompt"], way
        # It is opened to read, and a phone would put its keyboard over the buttons.
        expect(page.locator("#hand-text")).not_to_be_focused()
        # It is written already, and nobody else spoke who could mind.
        expect(page.locator("#hand-tidy-row")).to_be_hidden()
        expect(page.locator("#hand-agreed")).to_be_hidden()
        expect(page.locator("#hand-copy")).to_be_enabled()
        page.click("#hand >> text=Close")
    page.click("#work .step >> text=Get prompt >> nth=0")
    expect(page.locator("#hand-title")).to_have_text("Your prompt for this step")
    page.click("#hand >> text=Close")

    # With a second voice in it, the other person's yes is asked for. People Hemi could remember
    # come after the results, because few need that and everyone needs those.
    record("Person 1", "Person 2")
    heard = "{ detail: [{ speaker: 'Person 2', seconds: 48 }] }"
    page.evaluate(f"dispatchEvent(new CustomEvent('hemi-voices-heard', {heard}))")
    answer("sum", {"notes": {**notes, "project": None}})
    answer("prompt", {"prompt": "Plan the evening."})
    expect(page.locator(".prompt-full")).to_contain_text("Plan the evening.")
    without = [one for one in order if one != "First version"]
    expect(titles).to_have_text([*without, "People Hemi can remember"])
    page.click("#hand-off")
    expect(page.locator("#hand-agreed")).to_be_visible()
    expect(page.locator("#hand-copy")).to_be_disabled()
    # All of its buttons are in sight on a small phone too, with the browser's own bars around it.
    if page.viewport_size and page.viewport_size["width"] < 760:
        page.set_viewport_size({"width": 375, "height": 553})
    hidden = "(window) => window.scrollHeight - window.clientHeight"
    assert page.locator("#hand").evaluate(hidden) == 0, page.locator("#hand").evaluate(hidden)
    page.check("#hand-agreed")
    big_enough(page, "the prompt's window")


def check_used_up(page: Page, address: str) -> None:
    """A session that Hemi's AI has not read still gives a prompt, and a way to a summary."""
    notes = {**SUMMARY, "project": None}
    answers: list[tuple[int, dict[str, Any]]] = [
        (429, {"problem": "used-up"}),
        (503, {"problem": "failed"}),
        (200, {"notes": notes}),
    ]

    def reply(route: Route) -> None:
        status, body = answers.pop(0)
        route.fulfill(status=status, json=body)

    page.route("**/api/sum", reply)
    page.route("**/api/prompt", lambda it: it.fulfill(json={"prompt": "Plan the evening."}))
    page.goto(address + "app.html")
    work, alert = page.locator("#work"), page.locator("#alert")
    start(page)
    page.click("#listen-big")
    page.evaluate("written('it', ['The cafe opens on Friday at nine', []])")
    # The window says what happened and when it works again, where the summary would be. Nothing
    # is wrong with the session, so no red box says so.
    expect(work).to_contain_text("used up for today")
    expect(work).to_contain_text(re.compile(r"It starts again .*at \d"))
    expect(work).to_contain_text("Your session is saved.")
    expect(work).to_be_visible()
    expect(alert).to_be_hidden()
    expect(page.locator("#pane-work h2:visible")).to_have_text(["Summary", "Your prompt"])
    # The prompt needs no AI of Hemi's, so it is ready to go, and it is the one bright button.
    expect(page.locator(".prompt-full")).to_contain_text("I thought out loud")
    expect(page.locator("#pane-work .button-main:visible")).to_have_text(["Open in Claude"])
    big_enough(page, "without a summary")
    page.click("#hand-off")
    assert "opens on Friday at nine" in page.input_value("#hand-text")
    expect(page.locator("#hand-tidy-row")).to_be_hidden()
    page.click("#hand >> text=Close")
    # Another try that fails says so in the same place, and one that works brings the summary.
    expect(page.locator("#sum-up")).to_have_text("Sum up")
    page.click("#sum-up")
    expect(work).to_contain_text("did not answer")
    expect(alert).to_be_hidden()
    page.click("#sum-up")
    expect(work).to_contain_text("You want an app that splits bills.")
    expect(work).not_to_contain_text("did not answer")
    expect(page.locator(".prompt-full")).to_contain_text("Plan the evening.")
    page.wait_for_function("!document.documentElement.classList.contains('morphing')")

    # When someone says stop, nothing is sent. Then the summary is one press away and comes
    # first, and what was heard by plain rules comes last, without empty headings.
    start(page)
    page.evaluate("hear('s', 1, 'what if the cafe had a reading corner')")
    page.evaluate("hear('s', 2, 'Hemi, stop listening.')")
    page.evaluate("written('s', ['What if the cafe had a reading corner?', []])")
    expect(alert).to_contain_text("unless you press Sum up")
    if page.locator("#views").is_visible():
        page.click("#views >> text=Summary")
    expect(page.locator("#pane-work .button-main:visible")).to_have_text(["Sum up"])
    titles = page.locator("#pane-work h2:visible")
    expect(titles).to_have_text(
        ["Your prompt", "The idea", "Ideas, and who raised them", "First version"]
    )
    page.click("#sketch >> text=Get prompt")
    expect(page.locator("#hand-title")).to_have_text("Your prompt")
    assert "a reading corner" in page.input_value("#hand-text")
    expect(page.locator("#hand-tidy-row")).to_be_visible()
    page.click("#hand >> text=Close")
    expect(page.locator("#pane-work")).not_to_contain_text("No idea heard yet")


# The real ears of the page, on a device where someone pressed "Don't allow".
REFUSED = """
navigator.mediaDevices.getUserMedia = async () => {
  throw new DOMException("Permission denied", "NotAllowedError");
};
if (location.hash === "#restarted") sessionStorage.setItem("hemi-stage", "loading voices");
"""


def check_refused(page: Page, address: str) -> None:
    """Who did not allow the microphone reads how to, and every button named there exists."""
    page.goto(address + "app.html")
    page.click("#listen-big")
    alert = page.locator("#alert")
    expect(alert).to_contain_text("Try again and choose Allow")
    expect(alert).to_contain_text("the icon beside the web address")
    expect(alert).not_to_contain_text("To report this")
    expect(page.locator("#app")).to_have_attribute("data-state", "idle")
    expect(page.locator("#listen-big")).to_be_enabled()
    expect(page.locator("#listen-big")).to_be_in_viewport(ratio=1)
    expect(page.locator("#conversations li")).to_have_count(0)
    # Learning a voice needs the microphone too, and says the same.
    if page.locator("#open-side").get_attribute("aria-expanded") != "true":
        page.click("#open-side")
    page.click("#voices")
    page.fill("#voices-name", "Noor")
    page.check("#voices-agreed")
    page.click("#voices-record")
    expect(page.locator("#voices-note")).to_contain_text("Try again and choose Allow")
    # After a restart for lack of memory too, the button has the name that people see on it.
    page.goto(address + "app.html?again#restarted")
    expect(alert).to_contain_text("This page restarted")
    expect(alert).to_contain_text("Press Record to try again")


def check_coming_back(page: Page, address: str) -> None:
    """Who comes back finds their last session, also without knowing where the menu is."""
    notes = {**SUMMARY, "project": None}
    page.route("**/api/sum", lambda it: it.fulfill(json={"notes": notes}))
    page.route("**/api/prompt", lambda it: it.fulfill(json={"prompt": "Plan the evening."}))
    last, hint = page.locator("#last-session"), page.locator("#alert")

    def session(number: int) -> None:
        start(page)
        page.click("#listen-big")
        page.evaluate(f"written('it{number}', ['We split the bill tonight', []])")
        expect(page.locator(".prompt-full")).to_contain_text("Plan the evening.")
        page.wait_for_function("!document.documentElement.classList.contains('morphing')")

    page.goto(address + "app.html")
    beside = page.locator("#side").is_visible() and page.locator("#side").bounding_box()["x"] >= 0
    if beside:
        page.click("#open-side")
    # A first visit shows the face and the circle, and nothing else.
    expect(page.locator("#listen-big")).to_be_visible()
    expect(last).to_be_hidden()
    # After the first session, one line says that it is saved and where, and goes away again.
    session(1)
    expect(hint).to_contain_text("Saved in this browser")
    expect(hint).to_contain_text("menu at the top left")
    expect(hint).to_be_hidden(timeout=12000)
    page.reload()
    session(2)
    page.wait_for_timeout(300)
    expect(hint).to_be_hidden()

    page.reload()
    # Beside an open list the line would only repeat it. Without one it stands between the face
    # and the circle, large enough for a thumb, and leads back to the newest session.
    if beside:
        expect(page.locator("#conversations li")).to_have_count(2)
        expect(last).to_be_hidden()
        page.click("#open-side")
    expect(last).to_have_text("Last session: Bill splitting app")
    usual = page.viewport_size
    assert usual
    small: ViewportSize = {"width": 375, "height": 553}
    for size in (usual,) if beside else (usual, small):
        page.set_viewport_size(size)
        page.wait_for_timeout(500)
        line = last.bounding_box()
        face = page.locator("#welcome .face").bounding_box()
        orb = page.locator("#orb").bounding_box()
        assert line and face and orb and line["height"] >= 44, (line, face, orb)
        assert face["y"] + face["height"] + 8 < line["y"], (face, line)
        assert line["y"] + line["height"] + 8 < orb["y"], (line, orb)
        assert page.evaluate("document.documentElement.scrollHeight <= innerHeight")
        big_enough(page, "the way back")
    page.set_viewport_size(usual)
    page.click("#last-session")
    expect(page.locator("#title")).to_have_text("Bill splitting app")
    expect(page.locator(".prompt-full")).to_contain_text("Plan the evening.")
    expect(last).to_be_hidden()
    # While someone types or takes the tutorial, it stays out of the way.
    page.reload()
    if beside:
        page.click("#open-side")
    expect(last).to_be_visible()
    page.click("#chat-big")
    expect(last).to_be_hidden()
    page.press("#ask", "Escape")
    expect(last).to_be_visible()
    if page.locator("#open-side").get_attribute("aria-expanded") != "true":
        page.click("#open-side")
    in_settings(page, "#show-tour")
    expect(page.locator("#tour")).to_be_visible()
    expect(last).to_be_hidden()
    # Where the words go is one press away from the line that says an AI reads them.
    page.click("#tour >> text=Skip")
    page.click("#cloud-line")
    expect(page.locator("#privacy")).to_be_visible()


def check_projects(page: Page, address: str) -> None:
    """A talk goes on with an earlier project. Hemi asks when it is not sure which one."""
    asked: list[tuple[str, dict[str, Any]]] = []
    notes: dict[str, Any] = {**SUMMARY, "decided": ["The shelf is oak."], "points": []}
    shelf = {"name": "Phone shelf", "goal": "A shelf for phones by the door."}
    answers: list[dict[str, Any]] = [
        {**notes, "project": shelf},
        {**notes, "decided": [], "project": None, "continues": {"at": 0, "sure": True}},
        {**notes, "decided": [], "project": None, "continues": {"at": 0, "sure": False}},
    ]

    def reply(route: Route) -> None:
        name = route.request.url.rsplit("/", 1)[1]
        if name == "about":
            return route.fulfill(json={"about": []})
        asked.append((name, route.request.post_data_json))
        if name == "sum":
            route.fulfill(json={"notes": answers.pop(0)})
        else:
            route.fulfill(json={"prompt": f"Prompt {len(asked)}.", "page": FIRST_VERSION})

    page.route("**/api/*", reply)

    def talk(name: str, words: str) -> None:
        start(page)
        page.click("#listen-big")
        page.evaluate("([name, words]) => written(name, [words, []])", [name, words])
        expect(page.locator(".prompt-full")).to_be_visible()

    page.goto(address + "app.html")
    talk("one", "I want an oak shelf for the phones by the door")
    row = page.locator("#session-project")
    # With one project there is nothing to choose yet, so nothing stands between the summary and
    # what to do with it.
    expect(row).to_have_count(0)
    assert "projects" not in asked[0][1] and "background" not in asked[1][1], asked
    # The next talk is compared with it, and what is known goes along with the prompt.
    page.reload()
    asked.clear()
    talk("two", "Make the drawer of the shelf a bit deeper please")
    expect(row.locator("select option:checked")).to_have_text("Phone shelf")
    assert asked[0][1]["projects"][0]["name"] == "Phone shelf", asked
    known = asked[1][1]["background"]
    assert known["goal"] == shelf["goal"] and "The shelf is oak." in known["facts"], known
    # When Hemi is not sure it asks, and until then sends nothing it knows with the prompt.
    page.reload()
    asked.clear()
    talk("three", "Can we make it just a bit bigger than now")
    expect(row).to_contain_text("Is this about Phone shelf?")
    assert "background" not in asked[1][1], asked
    row.get_by_text("Yes").click()
    expect(row.locator("select option:checked")).to_have_text("Phone shelf")
    expect(page.locator(".prompt-full")).to_contain_text("Prompt 3.")
    assert "The shelf is oak." in asked[2][1]["background"]["facts"], asked
    # The person sees what Hemi knows, and can take out one thing or all of it.
    row.get_by_text("What Hemi knows").click()
    facts = page.locator("#known-facts li")
    expect(page.locator("#known-about")).to_contain_text("From 3 sessions")
    before = facts.count()
    page.get_by_label("Forget: The shelf is oak.").click()
    expect(facts).to_have_count(before - 1)
    expect(page.locator("#known-facts")).not_to_contain_text("oak")
    page.click("#known-forget")
    expect(page.locator("#known")).to_be_hidden()
    expect(row).to_have_count(0)
    page.reload()
    page.click("#conversations li >> nth=0")
    expect(page.locator(".prompt-full")).to_be_visible()
    expect(row).to_have_count(0)


# A microphone that a page may open by itself, and a browser that allows sound without a press
# (window.soundAllowed) or does not.
ACTION = """
window.openings = 0;
window.hemiDemo.microphone = async () => {
  if (localStorage.getItem('test.refused')) throw new Error('refused');
  window.openings += 1;
  return { getTracks: () => [{ stop() { window.micClosed = true; } }] };
};
window.hemiDemo.start = async (opened) => {
  window.openedBefore = Boolean(opened);
  window.hemiSay({ type: "state", state: "listening" });
};
Object.defineProperty(AudioContext.prototype, 'state', {
  get: () => localStorage.getItem('test.silent') ? 'suspended' : 'running' });
"""


def check_action(page: Page, address: str) -> None:
    """An iPhone's Action button opens a link that starts Hemi, or asks for one tap."""
    page.goto(address + "app.html")
    page.click("#open-side")
    in_settings(page, "#action-button")
    page.click("#action-copy")
    expect(page.locator("#action-copied")).to_have_text("Copied.")
    link = page.evaluate("navigator.clipboard.readText()")
    assert re.search(r"/app\?listen=[\w-]{13}$", link), link
    status = page.locator("#status-text")
    ready = page.locator("#ready")
    # The link made here starts by itself, and the code does not stay in the address.
    page.goto(link)
    expect(status).to_have_text("Listening")
    page.wait_for_timeout(600)
    expect(ready).to_be_hidden()
    assert page.evaluate("openedBefore") and page.url.endswith("/app"), page.url
    # Somebody else's link never opens the microphone. One tap anywhere starts it.
    page.goto(address + "app?listen=somebody-else")
    expect(ready).to_be_visible()
    assert page.evaluate("openings") == 0
    page.mouse.click(60, 120)
    expect(status).to_have_text("Listening")
    expect(ready).to_be_hidden()
    # Without its sound or the microphone Hemi does not start by itself.
    for reason in ("silent", "refused"):
        page.evaluate("(reason) => localStorage.setItem(`test.${reason}`, 1)", reason)
        page.goto(link)
        expect(ready).to_be_visible()
        page.wait_for_timeout(1200)
        expect(status).to_have_text("Not listening")
        assert reason == "refused" or page.evaluate("micClosed")
        page.evaluate("(reason) => localStorage.removeItem(`test.${reason}`)", reason)
    page.click("#ready >> text=Not now")
    expect(ready).to_be_hidden()
    expect(status).to_have_text("Not listening")


def check_recording(page: Page, address: str, shots: Path | None) -> None:
    """The live words are a preview. After Stop the words of the whole recording replace them."""

    def shot(name: str) -> None:
        if shots:
            page.wait_for_function("!document.documentElement.classList.contains('morphing')")
            page.screenshot(path=str(shots / f"{name}.png"))

    sent: list[str] = []
    project = {"name": "Fair Split", "goal": "An app that splits a bill."}

    def answer(name: str) -> Callable[[Route], None]:
        def reply(route: Route) -> None:
            sent.append(name)
            notes = {**SUMMARY, "project": dict(project) or None}
            prompt = "I want an app that splits bills."
            route.fulfill(json={"notes": notes, "prompt": prompt, "page": FIRST_VERSION})

        return reply

    for name in ("sum", "prompt", "build"):
        page.route(f"**/api/{name}", answer(name))
    page.goto(address + "app.html")
    text = page.locator("#stream .turn-text")
    escaped: list[str] = []
    page.on("response", lambda it: escaped.append(it.url) if "?out=" in it.url else None)
    expect(page.locator("#side-foot")).to_contain_text("recording is deleted")
    start(page)
    expect(page.locator("#app")).to_have_attribute("data-state", "listening")
    page.evaluate("hemiSay({ type: 'recorded', seconds: 75.2 })")
    expect(page.locator("#hearing-state")).to_have_text("Listening · 1:15")
    page.evaluate("hear('r', 1, 'the bill spitting at')")
    page.evaluate("hear('r', 2, 'Ask nor about it')")
    page.evaluate("hear('r', 3, 'something private')")
    page.evaluate("hear('r', 4, 'and a remainder')")
    # The person fixes the second line and deletes the third while Hemi listens.
    page.locator("#stream .turn >> nth=1").hover()
    page.locator("#stream .turn >> nth=1").get_by_label("Fix this line").click()
    page.fill(".turn-edit", "Ask Noor about it")
    page.press(".turn-edit", "Enter")
    page.locator("#stream .turn >> nth=2").hover()
    page.locator("#stream .turn >> nth=2").get_by_label("Delete this line").click()
    page.click("#confirm-yes")
    page.click("#listen-big")
    page.evaluate("hemiSay({ type: 'progress', done: 1, total: 4 })")
    # The record button is the circle with three buttons again, and Hemi thinks.
    expect(page.locator("#now")).to_have_attribute("data-phase", "thinking")
    expect(page.locator("#now p")).to_have_count(1)
    expect(page.locator("#chat-big")).to_be_visible()
    expect(page.locator("#hearing-state")).to_be_hidden()
    expect(page.locator("#listen-big")).to_be_disabled()
    shot("7-writing")
    page.evaluate(
        "written('one', ['The bill splitting app', ['r-1']], ['Ask nor about it', ['r-2']],"
        " ['something private', ['r-3']], ['And a reminder.', ['r-4']])"
    )
    expect(text).to_have_text(["The bill splitting app", "Ask Noor about it", "And a reminder."])
    # No other press: the summary, the prompt and the first version come one after the other.
    expect(page.locator("#work")).to_contain_text("You want an app that splits bills.")
    expect(page.locator(".prompt-full")).to_contain_text("I want an app that splits bills.")
    expect(page.locator(".made-frame")).to_be_visible()
    expect(page.locator("#title")).to_have_text("Bill splitting app")
    assert sent == ["sum", "prompt", "build"], sent
    shot("7-made")
    # The page it built is closed off: it cannot send anything or read this site.
    outcome = page.evaluate(ESCAPE)
    assert outcome == {"sent": False, "read": False, "ran": True}, outcome
    assert not escaped, escaped
    # Talk that was about nothing to build gets no first version.
    project.clear()
    waiting: list[Route] = []

    def hold(route: Route) -> None:
        waiting.append(route)

    page.route("**/api/sum", hold)
    start(page)
    page.click("#listen-big")
    page.evaluate("written('talk', ['Call the dentist and water the plants today', []])")
    # Turned on its side and back while Hemi reads, a phone still opens the results by itself.
    size = page.viewport_size
    assert size
    page.wait_for_timeout(100)
    page.set_viewport_size({**size, "width": 900 if size["width"] < 760 else 500})
    page.set_viewport_size(size)
    page.wait_for_timeout(100)
    page.unroute("**/api/sum", hold)
    answer("sum")(waiting[0])
    expect(page.locator(".prompt-full")).to_be_visible()
    expect(page.locator("#sum-up")).to_have_text("Do it again")
    expect(page.locator("#sketch")).not_to_contain_text("First version")
    assert sent[3:] == ["sum", "prompt"], sent
    # A second of nothing says so kindly, and the circle is back.
    start(page)
    page.evaluate("hemiSay({ type: 'recorded', seconds: 1 })")
    page.click("#listen-big")
    page.evaluate("written('short')")
    expect(page.locator("#alert")).to_contain_text("only a second or two")
    expect(page.locator("#welcome .center-face")).to_be_visible()
    # A few words are written down and not sent on.
    start(page)
    page.click("#listen-big")
    page.evaluate("written('few', ['Milk and eggs', []])")
    expect(page.locator("#alert")).to_contain_text("only a few words")
    # After someone says stop, nothing goes to an AI by itself.
    start(page)
    page.evaluate("hear('no', 1, 'my secret plan is a boat with wings')")
    page.evaluate("hear('no', 2, 'Hemi, stop.')")
    page.evaluate("written('no', ['My secret plan is a boat with wings', ['no-1']])")
    expect(page.locator("#sum-up")).to_have_text("Sum up")
    # Nor when sound stays on this device.
    page.evaluate("window.cloudOn = false; dispatchEvent(new CustomEvent('hemi-cloud'))")
    start(page)
    page.click("#listen-big")
    page.evaluate("written('here', ['This one is staying on my own device', []])")
    expect(page.locator("#sum-up")).to_have_text("Sum up")
    assert len(sent) == 5, sent
    page.evaluate("window.cloudOn = true; dispatchEvent(new CustomEvent('hemi-cloud'))")
    count = page.locator("#conversations li").count()

    # A session deleted while Hemi listens stays deleted.
    start(page)
    page.evaluate("hear('s', 1, 'delete all of this')")
    page.click("#delete")
    page.click("#confirm-yes")
    page.click("#listen-big")
    page.evaluate(
        "hemiSay({ type: 'rewritten', recording: 'two', turns: [{ text: 'delete all of this',"
        " from: ['s-1'], speaker: '', start: 1,"
        " at: new Date(Date.now() - 60000).toISOString() }] })"
    )
    page.evaluate("hemiSay({ type: 'state', state: 'idle' })")
    expect(page.locator("#conversations li")).to_have_count(count)

    # When the day's live words are used up it goes on as a plain recorder. Someone can still
    # say stop.
    page.reload()
    start(page)
    page.evaluate("hemiSay({ type: 'live', on: false })")
    expect(page.locator("#words-hint")).to_contain_text("after you press Stop")
    page.evaluate("hemiSay({ type: 'aside', text: 'the snacks' })")
    expect(page.locator("#app")).to_have_attribute("data-state", "listening")
    page.evaluate("hemiSay({ type: 'aside', text: 'Stop.' })")
    expect(page.locator("#app")).to_have_attribute("data-state", "writing")

    # The words could not be written down. The recording waits, and a second try works.
    unfinished = "{ type: 'unfinished', id: 'three', startedAt: Date.now(), seconds: 754,"
    page.evaluate(f"hemiSay({unfinished} text: 'Hemi could not reach the cloud.' }})")
    expect(page.locator("#left")).to_be_hidden()
    page.evaluate("hemiSay({ type: 'state', state: 'idle' })")
    expect(page.locator("#left")).to_contain_text("could not reach the cloud")
    expect(page.locator("#left")).to_contain_text("12:34 long")
    shot("8-left")
    page.click("#left-write")
    assert page.evaluate("window.rewriting") == "three"
    expect(page.locator("#left")).to_be_hidden()
    page.evaluate("written('three', ['A snack rota', [], 'Ana'], ['With swaps', [], 'Ben'])")
    expect(text).to_have_text(["A snack rota", "With swaps"])
    expect(page.locator("#stream .turn-name")).to_have_text(["Ana", "Ben"])
    page.evaluate(f"hemiSay({unfinished} }})")
    page.click("#left-delete")
    page.click("#confirm-yes")
    expect(page.locator("#left")).to_be_hidden()
    assert page.evaluate("window.discarded") == ["three"]


def check_feel(page: Page, address: str) -> None:
    """How the app answers a finger: big enough targets, a drawer that follows, a sign it worked."""
    touch = page.context.new_cdp_session(page)

    def finger(kind: str, *at: float) -> None:
        points = [{"x": at[0], "y": at[1]}] if at else []
        touch.send("Input.dispatchTouchEvent", {"type": kind, "touchPoints": points})

    page.goto(address + "index.html")
    told = page.get_attribute("meta[name=description]", "content")
    big_enough(page, "Home")
    page.goto(address + "app.html")
    # A link to the app says the same about Hemi as a link to Home.
    for about in ("meta[name=description]", "meta[property='og:description']"):
        assert page.get_attribute(about, "content") == told, about
    big_enough(page, "the start")
    page.click("#open-side")
    big_enough(page, "the sidebar")
    # Pulled past its edge the drawer gives a little and springs back. Pushed away, it closes.
    side = page.locator("#side")
    left = lambda: side.bounding_box()["x"]  # noqa: E731
    finger("touchStart", 100, 500)
    for x in range(110, 230, 20):
        finger("touchMove", x, 500)
    assert 5 < left() < 60, left()
    finger("touchEnd")
    page.wait_for_timeout(400)
    assert left() == 0
    expect(page.locator("#app")).to_have_attribute("data-side", "open")
    finger("touchStart", 260, 500)
    for x in range(250, 50, -20):
        finger("touchMove", x, 500)
    assert left() < -100, left()
    finger("touchEnd")
    expect(page.locator("#app")).to_have_attribute("data-side", "closed")

    def example() -> None:
        page.goto(address + "index.html")
        page.goto(address + "app.html#example")

    example()
    big_enough(page, "the result")
    ways = page.locator("#sketch [data-ai]")
    expect(ways).to_have_text(["Open in Claude", "Open in ChatGPT"])
    # Copying says so on the button itself, soon enough to feel like an answer, and then stops.
    copy = page.locator("#copy-prompt")
    copy.scroll_into_view_if_needed()
    took = page.evaluate(
        """() => new Promise((done) => {
          const button = document.querySelector("#copy-prompt"), from = performance.now();
          new MutationObserver(() => done(performance.now() - from))
            .observe(button, { attributes: true, attributeFilter: ["class"] });
          button.click();
        })"""
    )
    assert took < 400, took
    expect(copy).to_have_class(re.compile("is-done"))
    expect(copy).not_to_have_class(re.compile("is-done"), timeout=3000)
    # The AI used last is first the next time.
    page.evaluate("addEventListener('click', (event) => event.preventDefault())")
    ways.nth(1).click()
    example()
    expect(ways).to_have_text(["Open in ChatGPT", "Open in Claude"])
    # With less motion asked for, everything still answers and nothing moves.
    page.emulate_media(reduced_motion="reduce")
    example()
    page.locator("#copy-prompt").click()
    expect(page.locator("#copy-prompt")).to_have_class(re.compile("is-done"))
    moves = page.evaluate(
        """() => document.getAnimations()
          .map((one) => one.transitionProperty ?? one.animationName ?? "moved")
          .filter((name) => name !== "opacity")"""
    )
    assert not moves, moves
    # Home's moving sections are plain lists then. Each picture stands above its list on a phone
    # and never covers the words.
    page.goto(address + "index.html")
    for name in ("features", "inside"):
        page.locator(f"#{name} .step >> nth=3").scroll_into_view_if_needed()
        picture = page.locator(f"#{name} .film").bounding_box()
        words = page.locator(f"#{name} .steps").bounding_box()
        assert picture and words, name
        assert picture["y"] + picture["height"] <= words["y"], (name, picture, words)


def main() -> None:
    chrome = sys.argv[1] if len(sys.argv) > 1 else None
    shots = Path(sys.argv[2]) if len(sys.argv) > 2 else None
    if shots:
        shots.mkdir(parents=True, exist_ok=True)
    server = serve()
    address = f"http://127.0.0.1:{server.server_address[1]}/"
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path=chrome, args=["--no-proxy-server"])
        for name, size in {"desktop": (1280, 800), "iphone": (393, 852)}.items():
            context = browser.new_context(
                viewport={"width": size[0], "height": size[1]},
                accept_downloads=True,
                permissions=["clipboard-read", "clipboard-write"],
            )
            context.add_init_script(SEEN + STAND_IN)
            page = context.new_page()
            page.set_default_timeout(5000)
            if name == "iphone":
                # On a phone the sidebar is a drawer, so open it before each use of it.
                check_phone(page, address, shots / name if shots else None)
            else:
                check(page, address, shots / name if shots else None)
            context.close()
            print(f"{name}: all checks passed")
        for name, size in {"recording": (1280, 800), "recording-phone": (393, 760)}.items():
            context = browser.new_context(viewport={"width": size[0], "height": size[1]})
            context.add_init_script(SEEN + STAND_IN + RECORDS)
            page = context.new_page()
            page.set_default_timeout(5000)
            check_recording(page, address, shots / name if shots else None)
            context.close()
            print(f"{name}: all checks passed")
        for name, size in {"chat": (1280, 800), "chat-phone": (393, 760)}.items():
            context = browser.new_context(viewport={"width": size[0], "height": size[1]})
            context.add_init_script(SEEN + STAND_IN)
            page = context.new_page()
            page.set_default_timeout(5000)
            check_chat(page, address)
            context.close()
            for part in (check_chat_meanwhile, check_typing):
                context = browser.new_context(viewport={"width": size[0], "height": size[1]})
                context.add_init_script(SEEN + STAND_IN)
                page = context.new_page()
                page.set_default_timeout(5000)
                part(page, address)
                context.close()
            print(f"{name}: all checks passed")
        for name, part, ears in (
            ("the results", check_results, STAND_IN + RECORDS),
            ("without Hemi's AI", check_used_up, STAND_IN + RECORDS),
            ("coming back", check_coming_back, STAND_IN + RECORDS),
            ("a refused microphone", check_refused, REFUSED),
        ):
            for width, height in ((1280, 800), (393, 760)):
                context = browser.new_context(
                    viewport={"width": width, "height": height},
                    has_touch=width < 400,
                    is_mobile=width < 400,
                )
                context.add_init_script(SEEN + ears)
                page = context.new_page()
                page.set_default_timeout(5000)
                part(page, address)
                context.close()
            print(f"{name}: all checks passed")
        context = browser.new_context()
        context.add_init_script(SEEN + STAND_IN)
        page = context.new_page()
        page.set_default_timeout(5000)
        check_claude(page, address)
        context.close()
        print("claude for the owner: all checks passed")
        context = browser.new_context()
        context.add_init_script(SEEN + STAND_IN + RECORDS)
        page = context.new_page()
        page.set_default_timeout(5000)
        check_projects(page, address)
        context.close()
        print("projects: all checks passed")
        context = browser.new_context(
            viewport={"width": 393, "height": 852},
            user_agent=IPHONE,
            permissions=["clipboard-read", "clipboard-write"],
        )
        context.add_init_script(SEEN + STAND_IN + ACTION)
        page = context.new_page()
        page.set_default_timeout(5000)
        check_action(page, address)
        context.close()
        print("the Action button: all checks passed")
        context = browser.new_context(
            viewport={"width": 393, "height": 760},
            has_touch=True,
            is_mobile=True,
            permissions=["clipboard-read", "clipboard-write"],
        )
        context.add_init_script(SEEN + STAND_IN + RECORDS)
        page = context.new_page()
        page.set_default_timeout(5000)
        check_feel(page, address)
        context.close()
        print("how it feels: all checks passed")
        context = browser.new_context()
        context.add_init_script(SEEN + ON_THE_MAC)
        page = context.new_page()
        page.set_default_timeout(5000)
        check_building(page, address)
        print("building on the Mac: all checks passed")
        browser.close()
    server.shutdown()


def check_phone(page: Page, address: str, shots: Path | None) -> None:
    if shots:
        shots.mkdir(parents=True, exist_ok=True)
    page.goto(address + "app.html")
    # On a phone the big face has the size and height of Home's: 46% of the width, 16% down.
    box = page.locator(".center-face").bounding_box()
    assert box and abs(box["width"] - 0.46 * 393) < 1 and abs(box["y"] - 0.16 * 852) < 2, box
    assert abs(box["x"] + box["width"] / 2 - 393 / 2) < 1, box
    # Under it, where the typing box will be, is the circle with the three buttons. All of
    # it fits on the screen without scrolling.
    orb = page.locator("#orb").bounding_box()
    assert orb and orb["y"] > box["y"] + box["height"] and orb["width"] > 170, (orb, box)
    assert page.evaluate("document.documentElement.scrollHeight <= innerHeight")
    expect(page.locator("#welcome-line")).to_be_in_viewport()
    expect(page.locator("#chat-big")).to_be_in_viewport()
    # Home and App are at the top right on a phone too, and the face is at the top left.
    page.evaluate("document.getElementById('site-links').hidden = false")
    expect(page.locator("#site-links a")).to_have_text(["Home", "App"])
    expect(page.locator("#site-links a >> nth=0")).to_be_in_viewport()
    expect(page.locator("#site-links a >> nth=0")).to_have_attribute("href", "./")
    expect(page.locator("#open-side")).to_be_in_viewport()
    expect(page.locator("#side")).not_to_be_in_viewport()
    if shots:
        page.screenshot(path=str(shots / "0-home.png"))
    start(page)
    # The circle itself turns into one red record button, and the transcript has the screen.
    expect(page.locator("#hearing-state")).to_have_text(re.compile("listening", re.I))
    expect(page.locator("#welcome")).to_be_hidden()
    expect(page.locator("#talk-big")).to_be_hidden()
    expect(page.locator("#chat-big")).to_be_hidden()
    page.wait_for_timeout(700)
    ring = page.locator("#orb").bounding_box()
    button = page.locator("#listen-big").bounding_box()
    assert ring and button and ring["width"] > 120, ring
    assert abs(button["x"] + button["width"] / 2 - 393 / 2) < 1, button
    assert abs(button["y"] + button["height"] / 2 - ring["y"] - ring["height"] / 2) < 1, button
    colour = page.evaluate(
        "getComputedStyle(document.getElementById('listen-big')).backgroundColor"
    )
    assert colour == "rgb(235, 85, 69)", colour
    expect(page.locator("#orb")).to_be_in_viewport(ratio=1)
    expect(page.locator("#words-hint")).to_contain_text("Start talking")
    expect(page.locator("#now")).to_have_attribute("data-phase", "listening")
    expect(page.locator("#pane-work")).to_be_hidden()
    expect(page.locator("#views")).to_be_hidden()
    page.evaluate("hemiSay({ type: 'preview', text: 'we keep forgetting' })")
    expect(page.locator("#preview")).to_have_text("we keep forgetting …")
    page.wait_for_function("!document.documentElement.classList.contains('morphing')")
    words = page.locator("#stream").bounding_box()
    assert words and words["height"] > 450, words
    if shots:
        page.screenshot(path=str(shots / "0b-hearing.png"))
    # Stopping before anything was heard turns it all back.
    page.click("#listen-big")
    expect(page.locator("#orb")).to_be_visible()
    expect(page.locator("#welcome .center-face")).to_be_visible()
    expect(page.locator("#hearing-state")).to_be_hidden()
    expect(page.locator("#divide")).to_be_hidden()
    page.wait_for_function("!document.documentElement.classList.contains('morphing')")
    start(page)
    long_line = "we keep forgetting whose turn it is to bring snacks to practice every week"
    page.evaluate(f"hear('a', 1, '{long_line}')")
    expect(page.locator("#words-hint")).to_be_hidden()
    expect(page.locator("#listen-big")).to_be_in_viewport()
    expect(page.locator("#download")).to_be_in_viewport()
    # Where no AI was asked, Hemi shows what plain rules worked out on the device after Stop: an
    # idea, someone else backing it, and an open question.
    for number, (who, said) in enumerate(
        [
            ("Ana", "what if it was an app that picks whose turn it is"),
            ("Ben", "yeah love that"),
            ("Ben", "we could send a reminder the night before"),
            ("Ana", "who pays for the snacks?"),
        ],
        start=2,
    ):
        page.evaluate(
            "([number, who, words]) => hemiSay({ type: 'heard', conversation: 'a',"
            " id: `a-${number}`, speaker: who, at: new Date().toISOString(), text: words })",
            [number, who, said],
        )
    expect(page.locator("#work")).to_be_hidden()
    page.click("#listen-big")
    # One window at a time, with a switch between them.
    expect(page.locator("#stream")).to_be_visible()
    page.click("#views >> text=Summary")
    expect(page.locator("#stream")).to_be_hidden()
    expect(page.locator("#rest .work-about")).to_contain_text("an app that picks whose turn")
    expect(page.locator("#rest .idea.is-agreed")).to_contain_text("Raised by Ana, backed by Ben")
    expect(page.locator("#rest .idea.is-open")).to_contain_text("send a reminder")
    expect(page.locator("#rest")).to_contain_text("who pays for the snacks?")
    expect(page.locator("#rest")).to_contain_text("no AI model")
    expect(page.locator(".sketch-about")).to_contain_text("picks whose turn")
    expect(page.locator(".sketch-rows li")).to_have_count(1)
    expect(page.locator(".sketch-rows li.is-waiting")).to_have_count(1)
    # The session also shows the start of its prompt, and says nothing is sent.
    expect(page.locator(".prompt-peek")).to_contain_text("You are helping a group")
    expect(page.locator("#sketch")).to_contain_text("Nothing is sent")
    expect(page.locator("#sketch .button")).to_have_text("Get prompt")
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    assert page.evaluate("document.documentElement.scrollHeight <= innerHeight")
    page.wait_for_function("!document.documentElement.classList.contains('morphing')")
    if shots:
        page.screenshot(path=str(shots / "1c-two-windows.png"))
    # An idea leads back to its line, and the prompt carries the notes.
    page.click("#rest .idea.is-agreed .idea-text")
    expect(page.locator(".turn.is-found")).to_be_in_viewport()
    page.click("#hand-off")
    assert "Ideas someone backed:" in page.input_value("#hand-text")
    page.click("#hand >> text=Close")
    # Under the finished session are the three buttons again.
    expect(page.locator("#hearing-state")).to_be_hidden()
    expect(page.locator("#divide")).to_be_hidden()
    for part in ("#listen-big", "#talk-big", "#chat-big"):
        expect(page.locator(part)).to_be_in_viewport()
    # Online the links to Hemi's other pages show without opening the menu.
    expect(page.locator("#site-links a >> nth=1")).to_be_in_viewport()
    overflow = page.evaluate("document.documentElement.scrollWidth - window.innerWidth")
    assert overflow <= 0, f"the page is {overflow}px wider than the phone"
    if shots:
        page.screenshot(path=str(shots / "1-conversation.png"))
    page.click("#hand-off")
    expect(page.locator("#hand-copy")).to_be_in_viewport()
    if shots:
        page.screenshot(path=str(shots / "1b-hand-off.png"))
    page.click("#hand >> text=Close")
    page.click("#open-side")
    # A finger cannot hover, so the way to delete a session is always in sight.
    expect(page.locator("#conversations .side-delete")).to_be_in_viewport()
    expect(page.get_by_text("Example sessions")).to_have_count(0)
    if shots:
        page.wait_for_timeout(300)
        page.screenshot(path=str(shots / "2-menu.png"))


if __name__ == "__main__":
    main()
