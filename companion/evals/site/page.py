"""Drives Hemi's page in a real Chrome and checks what a visitor can do with it.

    uv run --with playwright python evals/site/page.py [path/to/chrome] [folder for screenshots]

The page's ears are replaced with a stand-in that says made-up lines, so no microphone or
speech model is needed. Everything else is the real page from `src/hemi/site/`.
"""

from __future__ import annotations

import functools
import http.server
import sys
import threading
from pathlib import Path

from playwright.sync_api import Page, expect, sync_playwright

SITE = Path(__file__).parents[2] / "src" / "hemi" / "site"

STAND_IN = """
window.hemiDemo = {
  canBuild: false,
  canKeep: true,
  connect(receive) { window.hemiSay = receive; receive({ type: "state", state: "idle" }); },
  async start() { window.hemiSay({ type: "state", state: "listening" }); },
  async stop() { window.hemiSay({ type: "state", state: "idle" }); },
  async voices() { window.voicesOpened = true; },
};
window.hear = (conversation, number, text) => window.hemiSay({
  type: "heard", id: `${conversation}-${number}`, conversation, speaker: "",
  at: new Date().toISOString(), text,
});
"""


class Quiet(http.server.SimpleHTTPRequestHandler):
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


def check_building(page: Page, address: str) -> None:
    """On the Mac the page can build, and keeping in the browser is not offered."""
    page.goto(address + "app.html")
    expect(page.locator("#keep-row")).to_be_hidden()
    expect(page.locator("#voices")).to_be_hidden()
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
    assert page.evaluate("localStorage.length") == 0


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

    page.goto(address + "app.html")
    expect(page.locator("#title")).to_have_text("Hemi")
    expect(page.locator("#keep")).to_have_attribute("aria-checked", "false")
    shot("1-hemi")

    # Voices opens what the voices file provides.
    page.click("#voices")
    page.wait_for_function("window.voicesOpened === true")

    # Talking to Hemi and the Hemlings are a layout: they answer that nothing is connected.
    page.fill("#ask", "What did we agree on yesterday?")
    expect(page.locator("#mode-chat")).to_have_attribute("aria-pressed", "true")
    expect(page.locator("#mode-why")).to_have_text("Hemi picked Chat. Tap to change.")
    page.press("#ask", "Enter")
    expect(page.locator("#turns-home")).to_contain_text("I can't answer yet")

    # Chat or Code: Hemi guesses from what is typed, shows its guess, and a tap overrides it.
    page.fill("#ask", "Build what we talked about")
    expect(page.locator("#mode-code")).to_have_attribute("aria-pressed", "true")
    expect(page.locator("#mode-why")).to_have_text("Hemi picked Code. Tap to change.")
    page.click("#mode-chat")
    expect(page.locator("#mode-chat")).to_have_attribute("aria-pressed", "true")
    expect(page.locator("#mode-why")).to_have_text("You picked Chat.")
    page.click("#mode-code")
    page.press("#ask", "Enter")
    expect(page.locator("#turns-home")).to_contain_text("I can't write code yet")
    expect(page.locator(".mode-tag >> nth=1")).to_have_text("Code")
    expect(page.locator("#mode-why")).to_have_text("")
    page.click("#clear")
    page.click("#hemlings button >> nth=1")
    expect(page.locator("#title")).to_have_text("Name the app")
    expect(page.locator("#turns-home")).to_contain_text("Example.")
    page.click("text=Snack Turn")
    expect(page.locator("#alert")).to_contain_text("This is an example")
    shot("2-hemling")

    # Listening: lines land in a conversation of their own, which can be fixed and named.
    page.click("#mic")
    page.click("#agree-yes")
    expect(page.locator("#status-text")).to_have_text("Listening")
    page.evaluate("hear('a', 1, 'we keep forgetting whose turn it is to bring snacks')")
    page.evaluate("hear('a', 2, 'so a snack wrote a app')")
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
    page.click("#hand >> text=Close")

    # From a conversation, a tap on Chat leads back to Hemi's own chat.
    page.click("#mode-chat")
    expect(page.locator("#title")).to_have_text("Hemi")
    expect(page.locator("#mode-chat")).to_have_attribute("aria-pressed", "true")
    page.click("#conversations button")

    with page.expect_download() as download:
        page.click("#download")
    words = Path(download.value.path()).read_text()
    assert "Eli: So a snack rota app." in words and words.startswith("Snack rota\n"), words
    assert download.value.suggested_filename.endswith("-snack-rota.txt")

    # Nothing was kept, because nobody chose that.
    assert page.evaluate("localStorage.length") == 0
    page.click("#mic")
    expect(page.locator("#status-text")).to_have_text("Not listening")

    # Keeping is a choice, and it covers only conversations that start afterwards.
    page.click("#keep")
    page.click("#confirm-yes")
    expect(page.locator("#keep")).to_have_attribute("aria-checked", "true")
    page.click("#mic")
    expect(page.locator("#agree-text")).to_contain_text("keep the words on this device")
    page.click("#agree-yes")
    page.evaluate("hear('b', 1, 'names first then it goes round in order')")
    page.click("#mic")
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
    expect(page.locator("#confirm-text")).to_contain_text("deletes the one conversation")
    page.click("#confirm-yes")
    expect(page.locator("#conversations button")).to_have_count(0)
    assert page.evaluate("localStorage.length") == 0
    expect(page.locator("#title")).to_have_text("Hemi")

    # A link for a shortcut opens ready to listen, and still asks first.
    page.goto(address + "app.html?listen")
    expect(page.locator("#agree")).to_be_visible()
    expect(page.locator("#status-text")).to_have_text("Not listening")
    shot("4-listen-link")
    page.click("#agree-yes")
    expect(page.locator("#status-text")).to_have_text("Listening")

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
    for tab in ("tab-home", "tab-accessory"):
        page.evaluate(f"document.getElementById('{tab}').hidden = false")
    # The four symbol tabs sit under the typing box, and the plus opens a new conversation.
    box = page.locator("#composer").bounding_box()
    tabs = page.locator("#modes").bounding_box()
    assert box and tabs and tabs["y"] >= box["y"] + box["height"], (box, tabs)
    expect(page.locator("#modes .tab:visible")).to_have_count(4)
    if shots:
        page.screenshot(path=str(shots / "0-home.png"))
    page.click("#plus")
    expect(page.locator("#title")).to_have_text("New conversation")
    page.click("#open-side")
    page.click("#clear")
    expect(page.locator("#side")).not_to_be_in_viewport()
    page.click("#mic")
    page.click("#agree-yes")
    long_line = "we keep forgetting whose turn it is to bring snacks to practice every week"
    page.evaluate(f"hear('a', 1, '{long_line}')")
    expect(page.locator("#download")).to_be_in_viewport()
    expect(page.locator("#mode-code")).to_have_attribute("aria-pressed", "false")
    expect(page.locator("#mode-chat")).to_have_attribute("aria-pressed", "false")
    expect(page.locator("#mic")).to_be_in_viewport()
    # Online the links to Hemi's other pages show without opening the menu.
    for tab in ("tab-home", "tab-accessory", "site-links"):
        page.evaluate(f"document.getElementById('{tab}').hidden = false")
    expect(page.locator("#site-links")).to_be_hidden()
    expect(page.locator("#tab-home")).to_be_in_viewport()
    expect(page.locator("#tab-accessory")).to_have_attribute("href", "accessory")
    expect(page.locator("#tab-accessory")).to_be_in_viewport()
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
    expect(page.locator("#hemlings button")).to_have_count(3)
    if shots:
        page.wait_for_timeout(300)
        page.screenshot(path=str(shots / "2-menu.png"))
    page.click("#hemlings button >> nth=0")
    expect(page.locator("#title")).to_have_text("Build the snack rota app")
    expect(page.locator("#mode-code")).to_be_in_viewport()
    expect(page.locator("#mic")).to_be_in_viewport()
    if shots:
        page.wait_for_timeout(300)
        page.screenshot(path=str(shots / "3-hemling.png"))


if __name__ == "__main__":
    main()
