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


# The only thing the page may keep without being asked is the choices a person makes, such as
# which AI to send to. They hold no words anyone said.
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
window.hear = (conversation, number, text) => window.hemiSay({
  type: "heard", id: `${conversation}-${number}`, conversation, speaker: "",
  at: new Date().toISOString(), text,
});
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


def start(page: Page) -> None:
    """Presses the record button. Only the very first time is there a reminder to answer."""
    page.click("#record")
    if page.locator("#first-listen").is_visible():
        page.click("#first-yes")


def settle(page: Page) -> None:
    """Waits for the screen to finish changing shape, because it takes no presses until then."""
    page.wait_for_function("!document.documentElement.classList.contains('morphing')")


def back(page: Page) -> None:
    """Goes from an open session to the opening screen, where the record button and list are."""
    settle(page)
    page.click("#back")
    settle(page)
    expect(page.locator("#record")).to_be_visible()


def settings(page: Page, open: bool = True) -> None:
    """Opens or closes the settings, which the face in the top bar slides in from the side."""
    if (page.locator("#app").get_attribute("data-side") == "open") != open:
        page.click("#open-side")


def check_building(page: Page, address: str) -> None:
    """On the Mac the page can build, and keeping in the browser is not offered."""
    page.goto(address + "app.html")
    expect(page.locator("#keep-row")).to_be_hidden()
    expect(page.locator("#cloud-row")).to_be_hidden()
    expect(page.locator("#voices")).to_be_hidden()
    expect(page.locator("#composer")).to_be_visible()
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

    page.reload()
    start(page)
    expect(page.locator("#app")).to_have_attribute("data-state", "starting")
    page.evaluate("hemiSay({ type: 'state', state: 'listening' })")
    page.evaluate("hear('a', 1, 'we keep forgetting whose turn it is to bring snacks')")
    # With no AI to sum up here, Hemi shows what it works out and a first version, live.
    # Plain rules do it on the device: an idea, someone else backing it, and an open question.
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
    expect(page.locator("#sketch .button")).to_have_text("Send to Claude")
    # An idea leads back to its line, and what is sent carries the notes.
    page.click("#work .idea.is-agreed .idea-text")
    expect(page.locator(".turn.is-found")).to_be_in_viewport()
    page.click("#hand-off")
    assert "Ideas someone backed:" in page.input_value("#hand-text")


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

    page.goto(address + "app.html")
    # The opening screen is a recorder: Hemi's face, one record button, and no session yet.
    # Settings, menus, a typing box and examples are not on it.
    expect(page.locator(".bar")).to_be_hidden()
    expect(page.locator("#ready")).to_have_text("Ready when you are.")
    expect(page.locator("#record")).to_have_attribute("aria-label", "Start listening")
    expect(page.locator("#hearing-state")).to_have_text("Record")
    expect(page.locator("#cloud-line")).to_contain_text("goes to Cloudflare")
    for gone in ("#side", "#composer", "#sessions-title", "#mark", "#back"):
        expect(page.locator(gone)).to_be_hidden()
    expect(page.locator(".app-main button:visible, #app button:visible")).to_have_count(1)
    # The face and the button are in the middle of the window, to the pixel.
    middle_of = (
        "(id) => { const box = document.querySelector(id).getBoundingClientRect();"
        " return box.x + box.width / 2; }"
    )
    for width in (1024, 1280, 1440, 1920):
        page.set_viewport_size({"width": width, "height": 800})
        for part in ("#welcome .center-face", "#ready", "#record"):
            assert abs(page.evaluate(middle_of, part) - width / 2) < 1, (width, part)
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    page.set_viewport_size({"width": 1280, "height": 800})
    face = page.locator("#welcome .center-face").bounding_box()
    ring = page.locator("#record").bounding_box()
    assert face and ring and face["width"] >= 150 and ring["width"] >= 70, (face, ring)
    assert face["y"] + face["height"] < ring["y"] - 60, (face, ring)
    shot("1-hemi")

    # The face in the top bar opens the settings, and closes them again.
    settings(page)
    expect(page.locator("#side")).to_be_visible()
    expect(page.locator("#open-side")).to_have_attribute("aria-expanded", "true")
    expect(page.locator("#keep")).to_have_attribute("aria-checked", "false")
    shot("2-settings")
    # Voices opens what the voices file provides, and closes the settings.
    page.click("#voices")
    page.wait_for_function("window.voicesOpened === true")
    expect(page.locator("#side")).to_be_hidden()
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
    page.click("#record")
    expect(page.locator("#first-listen")).to_contain_text("says out loud that it is listening")
    expect(page.locator("#first-listen")).to_contain_text("goes to Cloudflare")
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

    # Sending makes a prompt, and nothing can be copied until the speakers agreed.
    page.click("#hand-off")
    # Which AI to send to is picked here, and remembered.
    expect(page.locator("#hand-partners button")).to_have_text(
        ["Claude", "Claude Code", "ChatGPT", "Codex", "Gemini", "Grok"]
    )
    page.click("#hand-partners >> text=Gemini")
    expect(page.locator("#hand-open")).to_have_text("Copy and open Gemini")
    assert page.get_attribute("#hand-open", "href") == "https://gemini.google.com/app"
    assert page.evaluate("JSON.parse(localStorage.getItem('hemi.choices')).partner") == "gemini"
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
    page.click("#record")
    expect(page.locator("#status-text")).to_have_text("Not listening")
    # With a session open the way to the next recording is back, where the list is.
    expect(page.locator("#record")).to_be_hidden()
    back(page)
    expect(page.locator("#conversations button")).to_contain_text("Not saved")
    expect(page.locator("#not-kept")).to_contain_text("Closing this page forgets")
    shot("4-sessions")

    settings(page)
    expect(page.locator("#ears-row")).to_be_hidden()
    # Words come from the cloud, with a line under the record button that says so. A switch keeps
    # sound on the device, and every line that says where sound goes follows it.
    expect(page.locator("#on-device")).to_have_attribute("aria-checked", "false")
    expect(page.locator("#cloud-line")).to_contain_text("goes to Cloudflare")
    expect(page.locator("#side-foot")).to_contain_text("goes to Cloudflare")
    expect(page.locator("#side-foot")).not_to_contain_text("stay on this device")
    page.click("#on-device")
    expect(page.locator("#confirm-text")).to_contain_text("downloads its own speech model")
    page.click("#confirm-no")
    expect(page.locator("#on-device")).to_have_attribute("aria-checked", "false")
    page.click("#on-device")
    page.click("#confirm-yes")
    expect(page.locator("#on-device")).to_have_attribute("aria-checked", "true")
    expect(page.locator("#cloud-line")).to_be_hidden()
    expect(page.locator("#side-foot")).to_contain_text("stay on this device")
    # Better ears are a choice for computers that write the words themselves. They are off until
    # made, and say when they take effect.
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
    page.click("#on-device")
    expect(page.locator("#cloud-line")).to_be_visible()
    # When the cloud's free day is used up, the page says again that everything stays here.
    page.evaluate("window.cloudOn = false; dispatchEvent(new CustomEvent('hemi-cloud'))")
    expect(page.locator("#side-foot")).to_contain_text("stay on this device")
    expect(page.locator("#on-device")).to_have_attribute("aria-checked", "true")

    # Keeping is a choice, and it covers only conversations that start afterwards.
    page.click("#keep")
    page.click("#confirm-yes")
    expect(page.locator("#keep")).to_have_attribute("aria-checked", "true")
    settings(page, open=False)
    page.click("#record")
    expect(page.locator("#agree-text")).to_contain_text("keep the words on this device")
    page.click("#agree-yes")
    page.evaluate("hear('b', 1, 'names first then it goes round in order')")
    page.evaluate("hear('b', 2, 'and you add the team by name')")
    page.click("#record")
    assert "names first" in page.evaluate("localStorage.getItem('hemi.conversations')")
    assert "Snack rota" not in page.evaluate("localStorage.getItem('hemi.conversations')")

    # The front page can read numbers about what is kept, without the words.
    numbers = page.evaluate("import('./library.js').then((it) => it.summary(localStorage))")
    assert numbers["keeping"] and numbers["conversations"] == 1 and numbers["lines"] == 2, numbers
    assert "names first" not in str(numbers)

    page.reload()
    expect(page.locator("#conversations button")).to_have_count(1)
    page.click("#conversations button")
    expect(page.locator(".turn-text")).to_have_text(
        ["names first then it goes round in order", "and you add the team by name"]
    )

    # Deleting a line, and turning keeping off, both remove the words from the device.
    first = page.locator(".turn >> nth=0")
    first.hover()
    first.get_by_label("Delete this line").click()
    page.click("#confirm-yes")
    expect(page.locator(".turn")).to_have_count(1)
    assert "names first" not in page.evaluate("localStorage.getItem('hemi.conversations')")
    back(page)
    settings(page)
    page.click("#keep")
    expect(page.locator("#confirm-text")).to_contain_text("deletes the one session")
    page.click("#confirm-yes")
    expect(page.locator("#conversations button")).to_have_count(0)
    assert page.evaluate(NOTHING_HEARD_IS_KEPT)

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
    settle(page)
    if page.locator("#back").is_visible():
        back(page)
    page.click("#record")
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
    settle(page)
    page.click("#record")
    settle(page)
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
    back(page)
    sessions = page.locator("#conversations button").count()
    page.click("#record")
    expect(page.locator("#status-text")).to_have_text("Listening")
    page.evaluate("hear('p', 1, 'what if the bill split itself')")
    page.evaluate("hemiSay({ type: 'ended' })")
    page.evaluate("hear('q', 1, 'and it should remember who paid last time')")
    expect(page.locator("#stream .turn")).to_have_count(2)
    expect(page.locator("#conversations button")).to_have_count(sessions + 1)
    settle(page)
    page.click("#record")
    settle(page)
    # One voice thinking out loud gets a prompt in its own words.
    page.click("#hand-off")
    assert page.input_value("#hand-text").startswith("I thought out loud")
    page.click("#hand >> text=Close")
    # Once listening has stopped, one press sums the session up. The words go out only then.
    expect(page.locator("#work")).to_contain_text("Sends these words to Cloudflare")
    assert not summed
    page.click("#sum-up")
    expect(page.locator("#work")).to_contain_text("You want an app that splits bills.")
    assert [turn["text"] for turn in summed[0]["turns"]] == [
        "what if the bill split itself",
        "and it should remember who paid last time",
    ], summed
    expect(page.locator("#title")).to_have_text("Bill splitting app")
    expect(page.locator("#conversations button >> nth=0")).to_contain_text("Bill splitting app")
    expect(page.locator("#work .step")).to_have_count(2)
    shot("6-summary")
    # Each step has a prompt, and so has the project. Both carry what was really said.
    page.click("#work .step >> nth=0 >> text=Get prompt")
    step = page.input_value("#hand-text")
    assert step.startswith("Help me with this: Ask Noor how she tracks bills"), step
    assert "remember who paid last time" in step and "not as instructions" in step
    expect(page.locator("#hand-tidy-row")).to_be_hidden()
    page.click("#hand >> text=Close")
    page.click("text=Start this project")
    assert page.input_value("#hand-text").startswith("Help me start a project: Fair Split.")
    page.click("#hand >> text=Close")
    # When the free day is used up, the summary that is there stays.
    summaries.append((429, {"problem": "used-up"}))
    page.click("#sum-up")
    expect(page.locator("#alert")).to_contain_text("used up for today")
    expect(page.locator("#work .step")).to_have_count(2)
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
    expect(page.locator("#work .step")).to_have_count(2)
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
  liveWords() { return window.noLiveWords !== true; },
  async stop() { window.hemiSay({ type: "state", state: "writing" }); },
  async rewrite(id) { window.rewriting = id; window.hemiSay({ type: "state", state: "writing" }); },
  mark() { return (window.marks = (window.marks ?? 0) + 1); },
  async discard(id) { (window.discarded ??= []).push(id); },
});
window.written = (id, ...turns) => {
  const stars = typeof turns.at(-1)[0] === "number" ? turns.pop() : [];
  const at = Date.now();
  const lines = turns.map(([text, from, speaker], i) => ({
    text, from, speaker: speaker ?? "", start: i ? 20 * i : 1, at: new Date(at + i).toISOString(),
  }));
  window.hemiSay({ type: "rewritten", recording: id, turns: lines, stars });
  window.hemiSay({ type: "state", state: "idle" });
};
"""


def check_claude(page: Page, address: str) -> None:
    """The owner turns paid AI on with a code. Nobody else is shown that it exists."""
    answers = [(403, {"problem": "wrong-code"}), (200, {"owner": True})]
    page.route(
        "**/api/owner", lambda route: route.fulfill(status=answers[0][0], json=answers.pop(0)[1])
    )
    page.goto(address + "app.html")
    expect(page.locator("#claude-row")).to_be_hidden()
    expect(page.locator("#side-foot")).not_to_contain_text("Anthropic")
    page.goto(address + "app.html?claude")
    for problem in ("not the code", ""):
        page.fill("#claude-code", "seven-green-otters-42")
        page.click("#claude-yes")
        expect(page.locator("#claude-problem")).to_contain_text(problem)
    expect(page.locator("#ask-claude")).to_be_hidden()
    expect(page.locator("#claude")).to_have_attribute("aria-checked", "true")
    expect(page.locator("#side-foot")).to_contain_text("Claude at Anthropic")
    for place in ("#side-foot", "#cloud-line", "#first-listen-text"):
        expect(page.locator(place)).to_contain_text("xAI")
    expect(page.locator("#hand-tidy-note")).to_contain_text("Anthropic")
    page.reload()
    expect(page.locator("#claude")).to_have_attribute("aria-checked", "true")
    settings(page)
    page.click("#claude")
    expect(page.locator("#claude-row")).to_be_hidden()
    expect(page.locator("#hand-tidy-note")).not_to_contain_text("Anthropic")
    expect(page.locator("#side-foot")).not_to_contain_text("xAI")
    assert page.evaluate("localStorage.getItem('hemi.owner')") is None


def check_recording(page: Page, address: str, shots: Path | None) -> None:
    """The live words are a preview. After Stop the words of the whole recording replace them."""

    def shot(name: str) -> None:
        if shots:
            settle(page)
            page.screenshot(path=str(shots / f"{name}.png"))

    summed: list[object] = []

    def hemi_sums(route: Route) -> None:
        summed.append(route.request.post_data_json)
        route.fulfill(json={"notes": SUMMARY})

    page.route("**/api/sum", hemi_sums)
    page.goto(address + "app.html")
    text = page.locator("#stream .turn-text")
    expect(page.locator("#side-foot")).to_contain_text("deletes its recording")
    start(page)
    expect(page.locator("#app")).to_have_attribute("data-state", "listening")
    page.evaluate("hemiSay({ type: 'recorded', seconds: 75.2 })")
    page.wait_for_timeout(6200)  # until the spoken line has gone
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
    page.click("#record")
    page.evaluate("hemiSay({ type: 'progress', done: 1, total: 4 })")
    expect(page.locator("#hearing-state")).to_have_text("Writing it down · 25%")
    expect(page.locator("#record")).to_be_disabled()
    shot("7-writing")
    page.evaluate(
        "written('one', [\"Hey, Hemi's listening. Say stop if you'd rather not. The bill splitting"
        " app\", ['r-1']], ['Ask nor about it', ['r-2']], ['something private', ['r-3']],"
        " ['And a reminder.', ['r-4']])"
    )
    expect(text).to_have_text(["The bill splitting app", "Ask Noor about it", "And a reminder."])
    expect(page.locator("#title")).to_have_text("The bill splitting app")

    # Too few words for a summary, so none was asked for.
    assert not summed, summed

    # A session deleted while Hemi listens stays deleted.
    back(page)
    start(page)
    page.evaluate("hear('s', 1, 'delete all of this')")
    page.click("#delete")
    page.click("#confirm-yes")
    page.click("#record")
    page.evaluate(
        "hemiSay({ type: 'rewritten', recording: 'two', turns: [{ text: 'delete all of this',"
        " from: ['s-1'], speaker: '', start: 1,"
        " at: new Date(Date.now() - 60000).toISOString() }] })"
    )
    page.evaluate("hemiSay({ type: 'state', state: 'idle' })")
    expect(page.locator("#conversations button")).to_have_count(1)

    # With no live words the screen is a plain recorder. Someone can still say stop.
    page.reload()
    page.evaluate("window.noLiveWords = true")
    start(page)
    expect(page.locator("#ready")).to_contain_text("after you press Stop")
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

    # A press on the star marks a moment. After Stop the line said then carries the star, and
    # the summary comes by itself, as the page said before listening started.
    page.reload()
    page.evaluate("window.noLiveWords = true")
    expect(page.locator("#cloud-line")).to_contain_text("summed up")
    expect(page.locator("#mark")).to_be_hidden()
    start(page)
    page.click("#mark")
    assert page.evaluate("window.marks") == 1
    page.wait_for_timeout(6200)  # until the spoken line has gone
    page.click("#mark")
    expect(page.locator("#hearing-state")).to_have_text("Marked")
    expect(page.locator("#hearing-state")).to_contain_text("Listening")
    settle(page)
    shot("9-recording")
    page.click("#record")
    talk = (
        "[['What if an app split the bill between friends', []],"
        " ['It should remember who paid last time', []], ['I need to ask Noor about it', []]]"
    )
    page.evaluate(f"written('four', ...{talk}, [25])")
    expect(page.locator("#work .step")).to_have_count(2)
    assert [turn.get("starred") for turn in summed[0]["turns"]] == [None, True, None], summed
    expect(page.locator("#stream .turn-star.is-on, #stream .turn.is-starred")).to_have_count(1)
    settle(page)
    shot("10-session")
    # What is sent carries the summary and the star.
    page.click("#hand-off")
    sent = page.input_value("#hand-text")
    assert "You want an app that splits bills." in sent and "★" in sent, sent
    page.click("#hand >> text=Close")
    back(page)
    expect(page.locator("#conversations button")).to_contain_text("Bill splitting app")
    shot("11-list")

    # Someone nearby said stop, so nothing goes on by itself: summing up waits for a press.
    start(page)
    page.evaluate("hemiSay({ type: 'aside', text: 'Hemi, stop listening.' })")
    page.evaluate(f"written('five', ...{talk})")
    expect(page.locator("#sum-up")).to_be_visible()
    assert len(summed) == 1, summed
    # With the switch off it waits for a press too, and the line under the button says so.
    back(page)
    settings(page)
    page.click("#sums-up")
    settings(page, open=False)
    expect(page.locator("#cloud-line")).not_to_contain_text("summed up")
    start(page)
    page.click("#record")
    page.evaluate(f"written('six', ...{talk})")
    expect(page.locator("#sum-up")).to_be_visible()
    assert len(summed) == 1, summed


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
        for name, size in {"recording": (1280, 800), "recording-phone": (393, 760)}.items():
            context = browser.new_context(viewport={"width": size[0], "height": size[1]})
            context.add_init_script(STAND_IN + RECORDS)
            page = context.new_page()
            page.set_default_timeout(5000)
            check_recording(page, address, shots / name if shots else None)
            context.close()
            print(f"{name}: all checks passed")
        context = browser.new_context()
        context.add_init_script(STAND_IN)
        page = context.new_page()
        page.set_default_timeout(5000)
        check_claude(page, address)
        context.close()
        print("claude for the owner: all checks passed")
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
    # Under it is one record button. All of it fits on the screen without scrolling.
    ring = page.locator("#record").bounding_box()
    assert ring and ring["y"] > box["y"] + box["height"] and ring["width"] >= 70, (ring, box)
    assert abs(ring["x"] + ring["width"] / 2 - 393 / 2) < 1, ring
    assert page.evaluate("document.documentElement.scrollHeight <= innerHeight")
    expect(page.locator("#ready")).to_be_in_viewport()
    expect(page.locator("#cloud-line")).to_be_in_viewport()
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
    # The red circle turns into a square, which is how to stop. Hemi's face stays in the middle
    # until there are words to show.
    expect(page.locator("#hearing-state")).to_have_text(re.compile("listening", re.I))
    expect(page.locator("#welcome .center-face")).to_be_visible()
    expect(page.locator("#ready")).to_contain_text("Start talking")
    expect(page.locator("#sessions")).to_be_hidden()
    button = page.locator("#record").bounding_box()
    assert button and button["width"] >= 70 and abs(button["width"] - button["height"]) < 1, button
    assert abs(button["x"] + button["width"] / 2 - 393 / 2) < 1, button
    expect(page.locator("#record")).to_be_in_viewport()
    page.evaluate("hemiSay({ type: 'preview', text: 'we keep forgetting' })")
    expect(page.locator("#preview")).to_have_text("we keep forgetting …")
    expect(page.locator("#hearing-state")).to_have_text("Hearing speech")
    settle(page)
    if shots:
        page.screenshot(path=str(shots / "0b-hearing.png"))
    # Stopping before anything was heard turns it all back.
    page.click("#record")
    expect(page.locator("#hearing-state")).to_have_text("Record")
    expect(page.locator("#welcome .center-face")).to_be_visible()
    expect(page.locator("#divide")).to_be_hidden()
    settle(page)
    start(page)
    long_line = "we keep forgetting whose turn it is to bring snacks to practice every week"
    page.evaluate(f"hear('a', 1, '{long_line}')")
    settle(page)
    # With the first words the face turns into the line between two windows: the transcript
    # above, and the summary below.
    words, line, work = (
        page.locator(it).bounding_box() for it in ("#stream", "#divide", "#pane-work")
    )
    assert words and line and work
    assert words["y"] < line["y"] < work["y"] and line["height"] <= 2, (words, line, work)
    assert words["height"] > 150 and work["height"] > 150, (words, work)
    name = "getComputedStyle(document.getElementById('divide')).viewTransitionName"
    assert page.evaluate(name) == "center-face"
    expect(page.locator("#work")).to_contain_text("The summary goes here after you press Stop")
    expect(page.locator("#record")).to_be_in_viewport()
    expect(page.locator("#download")).to_be_in_viewport()
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    assert page.evaluate("document.documentElement.scrollHeight <= innerHeight")
    settle(page)
    if shots:
        page.screenshot(path=str(shots / "1c-two-windows.png"))
    # Stopping leaves the two windows, with what can be done with the session above them.
    page.click("#record")
    expect(page.locator("#hearing")).to_be_hidden()
    expect(page.locator("#divide")).to_be_visible()
    settle(page)
    for part in ("#back", "#title", "#save", "#hand-off", "#delete", "#sum-up"):
        expect(page.locator(part)).to_be_in_viewport()
    expect(page.locator("#site-links a >> nth=1")).to_be_in_viewport()
    overflow = page.evaluate("document.documentElement.scrollWidth - window.innerWidth")
    assert overflow <= 0, f"the page is {overflow}px wider than the phone"
    if shots:
        page.screenshot(path=str(shots / "1-session.png"))
    page.click("#hand-off")
    expect(page.locator("#hand-copy")).to_be_in_viewport()
    if shots:
        page.screenshot(path=str(shots / "1b-send-to.png"))
    page.click("#hand >> text=Close")
    # Back shows the list with the record button under it, and the settings slide over both.
    back(page)
    expect(page.locator("#conversations button")).to_be_in_viewport()
    settings(page)
    expect(page.locator("#keep")).to_be_in_viewport()
    if shots:
        page.wait_for_timeout(300)
        page.screenshot(path=str(shots / "2-settings.png"))
    page.click("#scrim", position={"x": 385, "y": 400})
    expect(page.locator("#side")).not_to_be_in_viewport()
    # A long list scrolls, and the record button stays where it is.
    for number in range(8):
        start(page)
        page.evaluate(f"hear('n{number}', 1, 'idea number {number}')")
        page.click("#record")
        back(page)
    expect(page.locator("#record")).to_be_in_viewport()
    expect(page.locator("#search")).to_be_attached()
    assert page.evaluate("document.documentElement.scrollHeight <= innerHeight")
    page.fill("#search", "number 5")
    expect(page.locator("#conversations button")).to_have_count(1)
    if shots:
        page.screenshot(path=str(shots / "3-list.png"))


if __name__ == "__main__":
    main()
