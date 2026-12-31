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
from pathlib import Path

from playwright.sync_api import Page, Route, expect, sync_playwright

SITE = Path(__file__).parents[2] / "src" / "hemi" / "site"

STAND_IN = """
window.hemiDemo = {
  canBuild: false,
  canKeep: true,
  canCloud: true,
  canTidy: true,
  canTalk: true,
  hold(on) { window.held = on; },
  canBetterEars: !/iPhone/.test(navigator.userAgent),
  betterEars() { return window.earsOn === true; },
  setBetterEars(on) { window.earsOn = on; },
  cloud() { return window.cloudOn === true; },
  setCloud(on) { window.cloudOn = on; },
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


# The only thing the page may keep without being asked is the menu choices, which are settings
# and hold no words anyone said.
NOTHING_HEARD_IS_KEPT = "Object.keys(localStorage).every((key) => key === 'hemi.choices')"


class Quiet(http.server.SimpleHTTPRequestHandler):
    def translate_path(self, path: str) -> str:
        # Cloudflare serves app.html at /app, and the pages link to it that way.
        found = super().translate_path(path)
        return found + ".html" if Path(found + ".html").is_file() else found

    def log_message(self, format: str, *args: object) -> None:
        pass


ON_THE_MAC = """
window.hemiDemo = {
  connect(receive) { window.hemiSay = receive; receive({ type: "state", state: "idle" }); },
  async start() {}, async stop() {},
  async build(text) { window.built = text; },
  async answer(yes) { window.answered = yes; },
};
"""


def start(page: Page, press: str = "#mic") -> None:
    """Presses a listen button. Only the very first time is there a reminder to answer."""
    page.click(press)
    if page.locator("#first-listen").is_visible():
        page.click("#first-yes")


def check_building(page: Page, address: str) -> None:
    """On the Mac the page can build, and keeping in the browser is not offered."""
    page.goto(address + "app.html")
    expect(page.locator("#keep-row")).to_be_hidden()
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


# A pretend voice: it says each sentence for a moment and writes down what it said.
PRETEND_VOICE = """
window.spoken = [];
window.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } };
Object.defineProperty(window, "speechSynthesis", { value: {
  getVoices: () => [{ localService: true, default: true, lang: "en-US", name: "Pretend" }],
  speak(line) {
    window.spoken.push({ text: line.text, held: window.held });
    this.now = setTimeout(() => line.onend(), 250);
  },
  cancel() { clearTimeout(this.now); },
} });
"""


def check_talk(page: Page, address: str, shots: Path | None) -> None:
    """Conversation: the person talks, Hemi asks its AI and answers out loud."""
    problems: list[str] = []
    page.on("pageerror", lambda error: problems.append(str(error)))
    asked: list[dict[str, object]] = []
    held_back: list[Route] = []
    hold_next = [False]

    def hemi_ai(route: Route) -> None:
        asked.append(route.request.post_data_json)
        if hold_next[0]:
            hold_next[0] = False
            held_back.append(route)
            return
        route.fulfill(json={"text": f"Answer {len(asked)}. That is all."})

    page.route("**/api/talk", hemi_ai)
    page.add_init_script(PRETEND_VOICE)
    page.goto(address + "app.html")

    # The first press says where the words go, without a box and without starting.
    page.click("#talk-big")
    expect(page.locator("#alert")).to_contain_text("goes as words to Cloudflare")
    expect(page.locator("#status-text")).to_have_text("Not listening")
    expect(page.locator("dialog[open]")).to_have_count(0)
    assert not asked
    page.click("#talk-big")
    expect(page.locator("#status-text")).to_have_text("Listening")
    expect(page.locator("dialog[open]")).to_have_count(0)
    # Hemi says that it is listening, with its own ears closed, and the face stays.
    page.wait_for_function('window.spoken[0]?.text === "Hemi\'s listening."')
    expect(page.locator("#welcome")).to_be_visible()
    page.wait_for_function("window.held === false")
    if shots:
        page.screenshot(path=str(shots / "7-talk-start.png"))
    # Its own voice, if some still gets through, is not taken for the person.
    page.evaluate("hear('t', 0, 'Hemis listening talk to me')")
    assert not asked

    page.evaluate("hear('t', 1, 'what should I cook tonight')")
    expect(page.locator("#hearing-state")).to_have_text("Speaking")
    expect(page.locator("#stream .turn")).to_have_count(2)
    expect(page.locator("#stream .turn-name >> nth=0")).to_have_text("You")
    expect(page.locator("#stream .turn-name >> nth=1")).to_have_text("Hemi")
    assert asked[0]["said"] == "what should I cook tonight" and asked[0]["before"] == []
    expect(page.locator("#hearing-state")).to_have_text("Listening")
    page.wait_for_function("window.held === false")
    said = page.evaluate("window.spoken")
    assert [one["text"] for one in said[-2:]] == ["Answer 1.", "That is all."], said
    assert all(one["held"] for one in said), said
    if shots:
        page.screenshot(path=str(shots / "7b-talk.png"))

    # Someone who goes on talking gets one answer to all of it, with the talk so far beside it.
    hold_next[0] = True
    page.evaluate("hear('t', 2, 'I have eggs')")
    page.wait_for_timeout(200)
    page.evaluate("hear('t', 3, 'and some old bread')")
    expect(page.locator("#stream .turn")).to_have_count(5)
    assert asked[-1]["said"] == "I have eggs and some old bread", asked[-1]
    assert asked[-1]["before"] == [
        {"from": "you", "text": "what should I cook tonight"},
        {"from": "hemi", "text": "Answer 1. That is all."},
    ], asked[-1]

    # Saying stop ends it and is not asked as a question. Nothing is kept unless saved.
    expect(page.locator("#hearing-state")).to_have_text("Listening")
    count = len(asked)
    page.evaluate("hear('t', 4, 'stop')")
    expect(page.locator("#status-text")).to_have_text("Not listening")
    page.wait_for_timeout(300)
    assert len(asked) == count
    assert page.evaluate(NOTHING_HEARD_IS_KEPT)
    # The talk is a session like any other, and hands off in the person's own words.
    page.click("#hand-off")
    assert page.input_value("#hand-text").startswith("I thought out loud")
    page.click("#hand >> text=Close")
    # From now on one press starts it, and Stop in the middle of an answer silences Hemi.
    page.click("#talk")
    expect(page.locator("#status-text")).to_have_text("Listening")
    page.wait_for_function("window.held === false")
    page.evaluate("hear('u', 1, 'tell me a story')")
    expect(page.locator("#hearing-state")).to_have_text("Speaking")
    page.wait_for_function("!document.documentElement.classList.contains('morphing')")
    page.click("#hearing-stop")
    words = page.evaluate("window.spoken.length")
    page.wait_for_timeout(600)
    assert page.evaluate("window.spoken.length") == words
    assert not problems, problems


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

    page.goto(address + "app.html")
    # The chat has no title or label of its own: the name is beside the face in the top bar.
    expect(page.locator(".bar")).to_be_hidden()
    expect(page.locator("#keep")).to_have_attribute("aria-checked", "false")

    # Voices opens what the voices file provides.
    page.click("#voices")
    page.wait_for_function("window.voicesOpened === true")

    # The menu under the box finds a project by name and opens it.
    page.click("#project-button")
    page.fill("#project-menu input", "quiz")
    expect(page.locator("#project-menu .menu-line")).to_have_count(1)
    page.click("#project-menu >> text=Quiz night")
    expect(page.locator("#title")).to_have_text("Quiz night")
    expect(page.locator("#project-menu")).to_be_hidden()
    page.click("#clear")
    expect(page.locator("#project-button")).to_be_visible()

    # On a computer the face is large. With the sidebar open, the face, the circle and the
    # row under it are centred in the space beside it, to the pixel, at several window
    # widths. With the sidebar hidden they are centred in the whole window.
    middle_of = (
        "(id) => { const box = document.querySelector(id).getBoundingClientRect();"
        " return box.x + box.width / 2; }"
    )
    for width in (1024, 1280, 1440, 1920):
        page.set_viewport_size({"width": width, "height": 800})
        beside = 272 + (width - 272) / 2
        for part in ("#welcome .center-face", "#welcome h1", "#orb", "#dock-row"):
            assert abs(page.evaluate(middle_of, part) - beside) < 1, (width, part)
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    page.set_viewport_size({"width": 1280, "height": 800})
    face = page.locator("#welcome .center-face").bounding_box()
    ring = page.locator("#orb").bounding_box()
    assert face and ring and face["width"] >= 150, face
    assert face["y"] + face["height"] < ring["y"] - 60, (face, ring)
    page.click("#open-side")
    page.wait_for_function(f"Math.abs(({middle_of})('#welcome .center-face') - 640) < 1")
    for part in ("#welcome h1", "#orb", "#dock-row"):
        assert abs(page.evaluate(middle_of, part) - 640) < 1, part
    expect(page.locator("#side")).to_be_hidden()
    page.click("#open-side")
    page.wait_for_function(f"Math.abs(({middle_of})('#welcome .center-face') - 776) < 1")
    expect(page.locator("#side")).to_be_visible()
    # The opening screen is one circle with three round buttons in an upside-down triangle:
    # Listen and Conversation on top, Chat under them. There is no typing box until Chat.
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
    expect(page.locator("#welcome >> text=See an example")).to_have_count(0)
    # Under the circle is the project, and lower still the model and the mode.
    project = page.locator("#project-button").bounding_box()
    model = page.locator("#model-button").bounding_box()
    assert project and model and orb["y"] + orb["height"] < project["y"] < model["y"], (
        project,
        model,
    )
    shot("1-hemi")

    # Chat brings out the typing box. Talking to Hemi is a layout: nothing is connected.
    # Chat turns the circle into the typing box, which stands where the circle was, with
    # Listen and Conversation beside Send. Escape on the empty box turns it back.
    page.click("#chat-big")
    expect(page.locator("#ask")).to_be_focused()
    expect(page.locator("#orb")).to_be_hidden()
    box = page.locator("#composer").bounding_box()
    assert box and abs(box["y"] + box["height"] / 2 - (orb["y"] + orb["height"] / 2)) < 220, (
        box,
        orb,
    )
    assert (
        page.evaluate("getComputedStyle(document.getElementById('composer')).viewTransitionName")
        == "chat-box"
    )
    expect(page.locator("#mic")).to_be_visible()
    expect(page.locator("#talk")).to_be_visible()
    shot("1b-chat")
    page.press("#ask", "Escape")
    expect(page.locator("#orb")).to_be_visible()
    expect(page.locator("#composer")).to_be_hidden()
    page.click("#chat-big")
    expect(page.locator("#composer")).to_be_visible()
    # While the shape is changing the page takes no presses.
    page.wait_for_function("!document.documentElement.classList.contains('morphing')")
    page.mouse.click(700, 120)
    expect(page.locator("#orb")).to_be_visible()
    page.click("#chat-big")
    page.fill("#ask", "Build what we talked about")
    page.press("#ask", "Enter")
    expect(page.locator("#turns-home")).to_contain_text("I can't answer yet")
    # One chat: there is nothing to pick between, only the typing box and the microphone.
    expect(page.locator("#mode-code, #modes")).to_have_count(0)
    # The listening button is a symbol with a name for screen readers, not a worded button.
    expect(page.locator("#mic")).to_have_attribute("aria-label", "Start listening")
    expect(page.locator("#mic-label")).to_be_hidden()
    # With something on screen to answer, the box is one slim line that says Reply.
    expect(page.locator("#ask")).to_have_attribute("placeholder", "Reply")
    expect(page.locator("#dock-ai")).to_be_visible()
    expect(page.locator("#project-button")).to_be_hidden()
    assert page.locator("#composer").bounding_box()["height"] < 60
    # The model and mode menus hold a choice, keep it on the device, and say nothing is
    # connected. The names are Hans's: one strongest and three more specialised.
    expect(page.locator("#model-name")).to_have_text("Apollo")
    page.click("#model-button")
    expect(page.locator("#model-menu")).to_contain_text("No model is connected yet")
    expect(page.locator("#model-menu .menu-item b")).to_contain_text(
        ["Zeus", "Athena", "Apollo", "Hermes"]
    )
    page.click("#model-menu >> text=Zeus")
    page.click("#model-menu >> text=Effort")
    page.click("#model-menu >> text=High")
    page.keyboard.press("Escape")
    expect(page.locator("#model-menu")).to_be_hidden()
    expect(page.locator("#model-button")).to_have_text("Zeus High")
    page.click("#mode-button")
    expect(page.locator("#mode-menu")).to_contain_text("says out loud when it starts listening")
    page.click("#mode-menu >> text=Auto")
    page.mouse.click(700, 300)
    expect(page.locator("#mode-menu")).to_be_hidden()
    # Which AI Hemi works with is a choice too, and Hand off opens that one.
    page.click("#partner-button")
    expect(page.locator("#partner-menu .menu-item b")).to_have_text(
        ["Claude", "Claude Code", "ChatGPT", "Codex", "Gemini", "Grok"]
    )
    expect(page.locator("#partner-menu")).to_contain_text("No account is connected")
    shot("1c-works-with")
    page.click("#partner-menu >> text=Gemini")
    expect(page.locator("#partner-button")).to_have_text("With Gemini")
    assert page.get_attribute("#hand-open", "href") == "https://gemini.google.com/app"
    page.keyboard.press("Escape")
    kept = page.evaluate("JSON.parse(localStorage.getItem('hemi.choices'))")
    assert (kept["model"], kept["effort"], kept["mode"]) == ("zeus", "high", "auto"), kept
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
    # Projects are examples: each has an icon for its kind and numbers its own versions.
    projects = page.locator("#projects button")
    expect(projects).to_have_count(3)
    icons = page.evaluate(
        "[...document.querySelectorAll('#projects path')].map((path) => path.getAttribute('d'))"
    )
    assert len(set(icons)) == 3, icons
    # A row is only the icon and the name, and each icon has its own quiet tint.
    expect(page.locator("#projects small")).to_have_count(0)
    tints = page.evaluate(
        "[...document.querySelectorAll('#projects svg')].map((it) => it.style.color)"
    )
    assert len(set(tints)) == 3 and all(tints), tints
    projects.nth(2).click()
    expect(page.locator("#title")).to_have_text("Quiz night")
    expect(page.locator("#title-tag")).to_have_text("Version 4")
    expect(page.locator("#turns-home")).to_contain_text("Example session.")
    expect(page.locator(".versions li")).to_have_count(4)
    expect(page.locator(".versions li >> nth=0")).to_contain_text("v4")
    page.click(".versions button >> nth=0")
    expect(page.locator("#alert")).to_contain_text("This is an example")
    shot("2-project")

    # Listening: lines land in a conversation of their own, which can be fixed and named.
    # A soft chime plays when listening starts: two notes, each a tone and a quiet overtone.
    page.evaluate(
        "window.tones = 0; const start = OscillatorNode.prototype.start;"
        " OscillatorNode.prototype.start = function (...when) {"
        " window.tones += 1; return start.apply(this, when); }; 0"
    )
    # The first press reminds the owner once to tell people. After that one press starts it,
    # with no question: Hemi's sound and its spoken line are how everyone nearby knows.
    page.evaluate("window.spoken = []; speechSynthesis.speak = (line) => spoken.push(line.text); 0")
    page.click("#mic")
    expect(page.locator("#first-listen")).to_contain_text("says out loud that it is listening")
    page.click("#first-yes")
    page.wait_for_function("JSON.parse(localStorage.getItem('hemi.choices') ?? '{}').told")
    expect(page.locator("#hearing-state")).to_contain_text("Hemi's listening. Say stop")
    page.wait_for_function("window.tones === 4")
    # Hemi's own voice is kept out of the transcript.
    page.evaluate("hear('a', 0, 'Hey Hemi is listening say stop if you would rather not')")
    expect(page.locator("#conversations button")).to_have_count(0)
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
    expect(page.locator("#conversations button")).to_have_count(1)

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
    expect(page.locator("#conversations button")).to_contain_text("Snack rota")
    shot("3-conversation")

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
            ]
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

    # Nothing was kept, because nobody chose that.
    assert page.evaluate(NOTHING_HEARD_IS_KEPT)
    page.click("#hearing-stop")
    expect(page.locator("#status-text")).to_have_text("Not listening")

    # Better ears are a choice for computers, off until made, and say when they take effect.
    if page.evaluate("hemiDemo.canBetterEars"):
        expect(page.locator("#ears")).to_have_attribute("aria-checked", "false")
        expect(page.locator("#ears-note")).to_contain_text("660 MB")
        page.click("#ears")
        expect(page.locator("#ears")).to_have_attribute("aria-checked", "true")
        expect(page.locator("#alert")).to_contain_text("next time you open Hemi")
        assert page.evaluate("window.earsOn === true")
        page.click("#ears")
        assert page.evaluate("window.earsOn === false")
    else:
        expect(page.locator("#ears-row")).to_be_hidden()
    # Words from the cloud are a choice, off until it is made, and every line that says where
    # sound goes follows it: the sidebar, the note under the box and the question to the group.
    expect(page.locator("#cloud")).to_have_attribute("aria-checked", "false")
    expect(page.locator("#side-foot")).to_contain_text("stay on this device")
    page.click("#cloud")
    expect(page.locator("#confirm-text")).to_contain_text("sent to Cloudflare")
    page.click("#confirm-no")
    expect(page.locator("#cloud")).to_have_attribute("aria-checked", "false")
    page.click("#cloud")
    page.click("#confirm-yes")
    expect(page.locator("#cloud")).to_have_attribute("aria-checked", "true")
    expect(page.locator("#side-foot")).to_contain_text("goes to Cloudflare")
    expect(page.locator("#side-foot")).not_to_contain_text("stay on this device")
    expect(page.locator("#dock-note")).to_contain_text("goes to Cloudflare")
    page.click("#mic")
    expect(page.locator("#agree-text")).to_contain_text("send the sound to Cloudflare")
    page.click("#agree button[value=no]")
    # When the cloud stops answering, the page says again that everything stays here.
    page.evaluate("window.cloudOn = false; dispatchEvent(new CustomEvent('hemi-cloud'))")
    expect(page.locator("#side-foot")).to_contain_text("stay on this device")
    expect(page.locator("#cloud")).to_have_attribute("aria-checked", "false")

    # Keeping is a choice, and it covers only conversations that start afterwards.
    page.click("#keep")
    page.click("#confirm-yes")
    expect(page.locator("#keep")).to_have_attribute("aria-checked", "true")
    page.click("#mic")
    expect(page.locator("#agree-text")).to_contain_text("keep the words on this device")
    page.click("#agree-yes")
    page.evaluate("hear('b', 1, 'names first then it goes round in order')")
    page.click("#hearing-stop")
    assert "names first" in page.evaluate("localStorage.getItem('hemi.conversations')")
    assert "Snack rota" not in page.evaluate("localStorage.getItem('hemi.conversations')")

    # The front page can read numbers about what is kept, without the words.
    numbers = page.evaluate("import('./library.js').then((it) => it.summary(localStorage))")
    assert numbers["keeping"] and numbers["conversations"] == 1 and numbers["lines"] == 1, numbers
    assert "names first" not in str(numbers)

    page.reload()
    expect(page.locator("#conversations button")).to_have_count(1)
    page.click("#conversations button")
    expect(page.locator(".turn-text")).to_have_text("names first then it goes round in order")

    # A typed note is added to the open conversation.
    page.fill("#ask", "Wren: and you add the team by name")
    page.press("#ask", "Enter")
    expect(page.locator(".turn >> nth=1").locator(".turn-name")).to_have_text("Wren")

    # Deleting a line, and turning keeping off, both remove the words from the device.
    first = page.locator(".turn >> nth=0")
    first.hover()
    first.get_by_label("Delete this line").click()
    page.click("#confirm-yes")
    expect(page.locator(".turn")).to_have_count(1)
    assert "names first" not in page.evaluate("localStorage.getItem('hemi.conversations')")
    page.click("#keep")
    expect(page.locator("#confirm-text")).to_contain_text("deletes the one session")
    page.click("#confirm-yes")
    expect(page.locator("#conversations button")).to_have_count(0)
    assert page.evaluate(NOTHING_HEARD_IS_KEPT)
    # The chat has no title or label of its own: the name is beside the face in the top bar.
    expect(page.locator(".bar")).to_be_hidden()

    # A link for a shortcut opens ready to listen, and asks for the one press a browser needs.
    page.goto(address + "app.html?listen")
    expect(page.locator("#first-listen")).to_be_visible()
    expect(page.locator("#status-text")).to_have_text("Not listening")
    shot("4-listen-link")
    page.click("#first-yes")
    expect(page.locator("#status-text")).to_have_text("Listening")
    # Anyone nearby can stop it by saying so, and the next start is one press with no question.
    page.evaluate("hear('s', 1, 'Hemi, stop listening.')")
    expect(page.locator("#status-text")).to_have_text("Not listening")
    expect(page.locator("#alert")).to_contain_text("Someone said stop")
    page.wait_for_function("!document.documentElement.classList.contains('morphing')")
    page.click("#mic")
    expect(page.locator("#first-listen")).to_be_hidden()
    expect(page.locator("#agree")).to_be_hidden()
    expect(page.locator("#status-text")).to_have_text("Listening")

    # After a session, Hemi offers to remember a person it told apart, and only offers: the
    # question about that person's yes is in the Voices dialog.
    for number, speaker in enumerate(["Person 1", "Person 2", "Person 2"]):
        page.evaluate(
            "([n, speaker]) => hemiSay({ type: 'heard', conversation: 'r', id: `r${n}`,"
            " speaker, at: new Date().toISOString(), text: 'we could split the bill' })",
            [number, speaker],
        )
    page.wait_for_function("!document.documentElement.classList.contains('morphing')")
    page.click("#hearing-stop")
    page.wait_for_function("!document.documentElement.classList.contains('morphing')")
    expect(page.locator("#work")).not_to_contain_text("People Hemi can remember")
    heard = "dispatchEvent(new CustomEvent('hemi-voices-heard', { detail: %s }))"
    page.evaluate(heard % "[{ speaker: 'Person 2', seconds: 48 }]")
    expect(page.locator("#work")).to_contain_text("Only with that person's yes")
    shot("5-remember")
    page.click("#work button:has-text('Remember Person 2')")
    page.wait_for_function("window.voicesOpened === 'Person 2'")
    named = "{ detail: { speaker: 'Person 2', name: 'Noor' } }"
    page.evaluate(f"dispatchEvent(new CustomEvent('hemi-voice-named', {named}))")
    page.evaluate(heard % "[]")
    expect(page.locator("#stream .turn-name", has_text="Noor")).to_have_count(2)
    expect(page.locator("#stream .turn-name", has_text="Person 1")).to_have_count(1)
    expect(page.locator("#work")).not_to_contain_text("People Hemi can remember")
    assert page.evaluate(NOTHING_HEARD_IS_KEPT)

    # Like a recorder: one press is one session, however long the pauses for thought. A long
    # silence ends a conversation for Hemi's ears, and the words after it land in the same session.
    page.wait_for_function("!document.documentElement.classList.contains('morphing')")
    sessions = page.locator("#conversations button").count()
    page.click("#mic")
    expect(page.locator("#status-text")).to_have_text("Listening")
    page.evaluate("hear('p', 1, 'what if the bill split itself')")
    page.evaluate("hemiSay({ type: 'ended' })")
    page.evaluate("hear('q', 1, 'and it should remember who paid last time')")
    expect(page.locator("#stream .turn")).to_have_count(2)
    expect(page.locator("#conversations button")).to_have_count(sessions + 1)
    page.wait_for_function("!document.documentElement.classList.contains('morphing')")
    page.click("#hearing-stop")
    page.wait_for_function("!document.documentElement.classList.contains('morphing')")
    # One voice thinking out loud gets a prompt in its own words.
    page.click("#hand-off")
    assert page.input_value("#hand-text").startswith("I thought out loud")
    page.click("#hand >> text=Close")
    # Nothing is kept until the person saves this one session. Keeping every session stays off.
    assert page.evaluate(NOTHING_HEARD_IS_KEPT)
    expect(page.locator("#save")).to_have_text("Save")
    page.click("#save")
    expect(page.locator("#save")).to_have_text("Saved")
    expect(page.locator("#save")).to_be_disabled()
    expect(page.locator("#keep")).to_have_attribute("aria-checked", "false")
    expect(page.locator("#side-foot")).to_contain_text("Sessions you saved stay on this device")
    kept = page.evaluate("localStorage.getItem('hemi.conversations')")
    assert "remember who paid" in kept and "split the bill" not in kept, kept
    shot("6-saved")
    # It is there the next time the page is opened, and deleting it takes it off the device.
    page.reload()
    expect(page.locator("#conversations button")).to_have_count(1)
    page.click("#conversations button")
    expect(page.locator("#stream .turn")).to_have_count(2)
    expect(page.locator("#save")).to_have_text("Saved")
    page.click("#delete")
    page.click("#confirm-yes")
    page.wait_for_function(
        "!localStorage.getItem('hemi.conversations').includes('remember who paid')"
    )

    # The browser itself notes the one refusal this check asked the stand-in AI for.
    problems = [problem for problem in problems if "429 (Too Many Requests)" not in problem]
    assert not problems, problems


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
            context.add_init_script(STAND_IN)
            page = context.new_page()
            page.set_default_timeout(5000)
            if name == "iphone":
                # On a phone the sidebar is a drawer, so open it before each use of it.
                check_phone(page, address, shots / name if shots else None)
            else:
                check(page, address, shots / name if shots else None)
            context.close()
            print(f"{name}: all checks passed")
        for name, size in {"desktop": (1280, 800), "iphone": (393, 852)}.items():
            context = browser.new_context(viewport={"width": size[0], "height": size[1]})
            context.add_init_script(STAND_IN)
            page = context.new_page()
            page.set_default_timeout(5000)
            check_talk(page, address, shots / name if shots else None)
            context.close()
            print(f"conversation, {name}: all checks passed")
        context = browser.new_context()
        context.add_init_script(ON_THE_MAC)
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
    expect(page.locator("#welcome h1")).to_be_in_viewport()
    expect(page.locator("#chat-big")).to_be_in_viewport()
    expect(page.locator("#model-button")).to_be_in_viewport()
    expect(page.locator("#partner-button")).to_be_in_viewport()
    expect(page.locator("#mode-button")).to_be_in_viewport()
    # Home and App are at the top right on a phone too, and the face is at the top left.
    page.evaluate("document.getElementById('site-links').hidden = false")
    expect(page.locator("#site-links a")).to_have_text(["Home", "App"])
    expect(page.locator("#site-links a >> nth=0")).to_be_in_viewport()
    expect(page.locator("#site-links a >> nth=0")).to_have_attribute("href", "./")
    expect(page.locator("#open-side")).to_be_in_viewport()
    expect(page.locator("#side")).not_to_be_in_viewport()
    if shots:
        page.screenshot(path=str(shots / "0-home.png"))
    start(page, "#listen-big")
    # The circle turns into the recording indicator, which is also how to stop. Hemi's face
    # turns into the line between two windows: the transcript above, and what Hemi works out
    # below. Until the first line is finished the transcript window says what is going on.
    expect(page.locator("#hearing-state")).to_have_text(re.compile("listening", re.I))
    expect(page.locator("#orb")).to_be_hidden()
    expect(page.locator("#welcome")).to_be_hidden()
    # The control is one large record button: a ring round a red square, pressed to stop.
    button = page.locator("#hearing-stop").bounding_box()
    assert button and button["width"] >= 70 and abs(button["width"] - button["height"]) < 1, button
    assert abs(button["x"] + button["width"] / 2 - 393 / 2) < 1, button
    expect(page.locator("#hearing-stop")).to_be_in_viewport()
    names = page.evaluate(
        "['hearing', 'divide'].map((id) =>"
        " getComputedStyle(document.getElementById(id)).viewTransitionName)"
    )
    assert names == ["chat-box", "center-face"], names
    expect(page.locator("#words-hint")).to_contain_text("Start talking")
    expect(page.locator("#pane-work")).to_contain_text("What Hemi works out")
    page.evaluate("hemiSay({ type: 'preview', text: 'we keep forgetting' })")
    expect(page.locator("#preview")).to_have_text("we keep forgetting …")
    expect(page.locator("#hearing-state")).to_have_text("Hearing speech")
    page.wait_for_function("!document.documentElement.classList.contains('morphing')")
    words, line, work = (
        page.locator(it).bounding_box() for it in ("#stream", "#divide", "#pane-work")
    )
    assert words and line and work
    assert words["y"] < line["y"] < work["y"] and line["height"] <= 2, (words, line, work)
    assert words["height"] > 150 and work["height"] > 150, (words, work)
    if shots:
        page.screenshot(path=str(shots / "0b-hearing.png"))
    # Stopping before anything was heard turns it all back.
    page.click("#hearing-stop")
    expect(page.locator("#orb")).to_be_visible()
    expect(page.locator("#welcome .center-face")).to_be_visible()
    expect(page.locator("#hearing")).to_be_hidden()
    expect(page.locator("#divide")).to_be_hidden()
    page.wait_for_function("!document.documentElement.classList.contains('morphing')")
    start(page, "#listen-big")
    expect(page.locator("#hearing")).to_be_visible()
    long_line = "we keep forgetting whose turn it is to bring snacks to practice every week"
    page.evaluate(f"hear('a', 1, '{long_line}')")
    expect(page.locator("#words-hint")).to_be_hidden()
    expect(page.locator("#hearing-stop")).to_be_in_viewport()
    expect(page.locator("#download")).to_be_in_viewport()
    # Hemi shows what it works out and a first version, live. Plain rules do it on the
    # device: an idea, someone else backing it, and an open question.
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
    expect(page.locator("#work .work-about")).to_contain_text("an app that picks whose turn")
    expect(page.locator("#work .idea.is-agreed")).to_contain_text("Raised by Ana, backed by Ben")
    expect(page.locator("#work .idea.is-open")).to_contain_text("send a reminder")
    expect(page.locator("#work")).to_contain_text("who pays for the snacks?")
    expect(page.locator("#work")).to_contain_text("no AI model")
    expect(page.locator(".sketch-about")).to_contain_text("picks whose turn")
    expect(page.locator(".sketch-rows li")).to_have_count(1)
    expect(page.locator(".sketch-rows li.is-waiting")).to_have_count(1)
    # The session also shows the start of its prompt, and says nothing is sent.
    expect(page.locator(".prompt-peek")).to_contain_text("You are helping a group")
    expect(page.locator("#sketch")).to_contain_text("Nothing is sent")
    # The sidebar calls it a session and says plainly that it is not kept.
    expect(page.locator("#not-kept")).to_contain_text("closing this page forgets them")
    expect(page.locator("#sketch .button")).to_have_text("Hand off to Claude")
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    assert page.evaluate("document.documentElement.scrollHeight <= innerHeight")
    page.wait_for_function("!document.documentElement.classList.contains('morphing')")
    if shots:
        page.screenshot(path=str(shots / "1c-two-windows.png"))
    # An idea leads back to its line, and Hand off carries the notes.
    page.click("#work .idea.is-agreed .idea-text")
    expect(page.locator(".turn.is-found")).to_be_in_viewport()
    page.click("#hand-off")
    assert "Ideas someone backed:" in page.input_value("#hand-text")
    page.click("#hand >> text=Close")
    # Stopping leaves the two windows and brings the typing box back.
    page.click("#hearing-stop")
    expect(page.locator("#hearing")).to_be_hidden()
    expect(page.locator("#divide")).to_be_visible()
    expect(page.locator("#mic")).to_be_in_viewport()
    # Online the links to Hemi's other pages show without opening the menu.
    expect(page.locator("#site-links a >> nth=1")).to_be_in_viewport()
    expect(page.locator("#mic")).to_be_in_viewport()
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
    expect(page.locator("#projects button")).to_have_count(3)
    if shots:
        page.wait_for_timeout(300)
        page.screenshot(path=str(shots / "2-menu.png"))
    page.click("#projects button >> nth=0")
    expect(page.locator("#title")).to_have_text("Snack rota")
    expect(page.locator("#mic")).to_be_in_viewport()
    if shots:
        page.wait_for_timeout(300)
        page.screenshot(path=str(shots / "3-project.png"))


if __name__ == "__main__":
    main()
