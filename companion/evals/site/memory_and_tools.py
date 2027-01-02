"""Drives Hemi's memory and tools in a real Chrome: what it remembers about a person, the events,
reminders and messages it prepares, and the search in old sessions.

    uv run --with playwright python evals/site/memory_and_tools.py [path/to/chrome] [folder]

Hemi's AI is a stand-in with made-up answers, so nothing is sent anywhere. Everything else is the
real page from `src/hemi/site/`. With a folder it also saves a picture of each step there.
"""

from __future__ import annotations

import json
import re
import sys
from collections.abc import Callable
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, urlparse

from page import IPHONE, RECORDS, SEEN, STAND_IN, serve, start
from playwright.sync_api import Error, Page, Route, expect, sync_playwright

NOW = "2027-01-02T14:07:00"  # a Saturday
Shot = Callable[[str], None]

CALL = {
    "kind": "event",
    "title": "Call with Ana",
    "day": "2027-01-05",
    "time": "15:00",
    "minutes": 30,
    "every": "",
}
MOM = {**CALL, "kind": "reminder", "title": "Call mom", "day": "2027-01-03", "minutes": 15}
LETTER = {
    "kind": "message",
    "way": "email",
    "to": "Ben",
    "address": "",
    "subject": "Saturday",
    "text": "Hi Ben,\n\nCan you bring the ladder on Saturday?\n\nThanks",
}


def answering(page: Page) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Stands in for Hemi's AI. Gives back what the page sent, and the answers still to come."""
    sent: list[dict[str, Any]] = []
    answers: list[dict[str, Any]] = []

    def reply(route: Route) -> None:
        sent.append(route.request.post_data_json)
        plain = {"say": "Ok.", "lines": [], "change": None, "make": False, "by": "gemma"}
        route.fulfill(json={**plain, **(answers.pop(0) if answers else {})})

    page.route("**/api/chat", reply)
    return sent, answers


def ask(page: Page, text: str) -> None:
    expect(page.locator(".is-thinking")).to_have_count(0)
    page.wait_for_function("!document.documentElement.classList.contains('morphing')")
    page.fill("#ask", text)
    page.press("#ask", "Enter")
    expect(page.locator(".message.is-you").last).to_contain_text(text)
    expect(page.locator(".is-thinking")).to_have_count(0)


def new_chat(page: Page, address: str) -> None:
    page.goto(address + "app.html")
    page.click("#chat-big")


def known(page: Page) -> list[str]:
    """The facts that are in the browser's storage."""
    saved = json.loads(page.evaluate("localStorage.getItem('hemi.memory')") or '{"facts": []}')
    return [fact["text"] for fact in saved["facts"]]


def side(page: Page) -> None:
    """Opens the sidebar where it is a drawer."""
    if page.locator("#app").get_attribute("data-side") == "closed":
        page.click("#open-side")


def check_events(page: Page, address: str, shot: Shot) -> None:
    """An event and a reminder go into the person's own calendar, by their own press."""
    phone = "iPhone" in page.evaluate("navigator.userAgent")
    sent, answers = answering(page)
    new_chat(page, address)
    answers.append({"say": "Here it is.", "cards": [CALL]})
    ask(page, "Put a call with Ana in my calendar for Tuesday at three, half an hour")
    assert sent[0]["now"] == {"day": "2027-01-02", "time": "14:07"}, sent
    assert sent[0]["facts"] == [], sent
    card = page.locator(".prepared")
    # The card is the result, so nothing else is offered under it.
    expect(page.locator("#make")).to_have_count(0)
    for words in ("Call with Ana", "Tuesday, January 5", "3:00 \u2013 3:30 PM", "Tue"):
        expect(card).to_contain_text(words)
    shot("event")
    ways = card.locator("a.button")
    names = ["Add to Apple Calendar", "Google Calendar"]
    expect(ways).to_have_text(names if phone else ["Add to Google Calendar", "Calendar file"])
    expect(ways.first).to_contain_class("button-main")
    google = ways.filter(has_text="Google Calendar")
    file = ways.filter(has_not_text="Google Calendar")
    asks = parse_qs(urlparse(google.get_attribute("href") or "").query)
    assert asks["text"] == ["Call with Ana"], asks
    assert asks["dates"] == ["20270105T150000/20270105T153000"], asks
    # Nothing has happened yet, and nothing says that it has.
    expect(card).not_to_contain_text(re.compile("added|saved", re.I))
    with page.expect_download() as download:
        file.click()
    written = Path(download.value.path()).read_text()
    assert download.value.suggested_filename == "call-with-ana.ics", download.value
    assert "SUMMARY:Call with Ana" in written and "DTSTART:20270105T150000Z" in written, written
    expect(card.locator("[role=status]")).to_contain_text("Add" if phone else "Open the file")

    # Everything in it can be changed by hand, and the new version is what goes out.
    card.get_by_label("Change").click()
    shot("event-change")
    card.get_by_label("What").fill("Call with Ana and Ben")
    card.get_by_label("Starts").fill("16:00")
    card.get_by_label("Ends").fill("17:00")
    card.get_by_label("Repeats").select_option("week")
    card.get_by_text("Done").click()
    expect(card).to_contain_text("4:00 \u2013 5:00 PM")
    expect(card).to_contain_text("Every Tuesday")
    asks = parse_qs(urlparse(google.get_attribute("href") or "").query)
    assert asks["text"] == ["Call with Ana and Ben"], asks
    assert asks["recur"] == ["RRULE:FREQ=WEEKLY;BYDAY=TU"], asks
    # Hemi knows the changed event when the next message is about it.
    answers.append({"say": "Here it is.", "cards": [MOM]})
    ask(page, "And remind me to call mom tomorrow at three")
    assert sent[1]["said"][1]["cards"][0]["title"] == "Call with Ana and Ben", sent
    expect(card.last).to_contain_text("Tomorrow, January 3")
    expect(card.last).to_contain_text("3:00 PM")
    expect(card.last).to_contain_text("remind", ignore_case=True)
    shot("reminder")
    # It is all there when the chat is opened again.
    page.reload()
    side(page)
    page.click("#conversations li > button")
    expect(card).to_have_count(2)
    expect(card.first).to_contain_text("Call with Ana and Ben")


def check_messages(page: Page, address: str, shot: Shot) -> None:
    """An email opens in the person's own mail, with the words they see here and can change."""
    phone = "iPhone" in page.evaluate("navigator.userAgent")
    _, answers = answering(page)
    new_chat(page, address)
    answers.append({"say": "Here it is.", "cards": [LETTER]})
    ask(page, "Email Ben and ask him to bring the ladder on Saturday")
    card = page.locator(".prepared")
    expect(card).to_contain_text("Email to Ben")
    expect(card.get_by_label("Subject")).to_have_value("Saturday")
    words = card.locator("textarea")
    expect(words).to_have_value(LETTER["text"])
    assert words.evaluate("(box) => box.scrollHeight - box.clientHeight") <= 1
    shot("message")
    # A phone zooms in on a box with smaller letters than this.
    size = words.evaluate("(box) => getComputedStyle(box).fontSize")
    assert float(size.removesuffix("px")) >= 16, size
    words.fill("Hi Ben,\n\nCan you bring both ladders?")
    ways = card.locator("a.button")
    expect(ways).to_have_text(["Open in Mail"] if phone else ["Open in Gmail", "Open in mail app"])
    link = ways.first.get_attribute("href") or ""
    assert link.startswith("mailto:" if phone else "https://mail.google.com/"), link
    assert "both%20ladders" in link or "both+ladders" in link, link
    expect(card).to_contain_text("Nothing is sent")
    page.evaluate("document.addEventListener('click', (event) => event.preventDefault())")
    ways.first.click()
    expect(card.locator("[role=status]")).to_contain_text("Send there")
    card.get_by_text("Copy", exact=True).click()
    assert "both ladders" in page.evaluate("navigator.clipboard.readText()")
    page.reload()
    side(page)
    page.click("#conversations li > button")
    expect(words).to_have_value("Hi Ben,\n\nCan you bring both ladders?")


def check_remembering(page: Page, address: str, shot: Shot) -> None:
    """What someone tells Hemi about themselves is kept on the device, in sight, with a way back."""
    sent, answers = answering(page)
    new_chat(page, address)
    answers.append({"say": "Nice.", "remember": ["Runs a bike shop", "Lives in Ghent"]})
    ask(page, "I run a bike shop and I live in Ghent")
    rows = page.locator(".learned")
    expect(rows).to_contain_text(["Runs a bike shop", "Lives in Ghent"])
    assert known(page) == ["Runs a bike shop", "Lives in Ghent"]
    shot("remembered")
    # One press takes it back.
    answers.append({"say": "Ok.", "remember": ["Has a dog called Pip"]})
    ask(page, "My dog is called Pip, I have a dog")
    rows.last.get_by_text("Undo").click()
    expect(rows.last).not_to_contain_text("Undo")
    assert known(page) == ["Runs a bike shop", "Lives in Ghent"]
    # What is known goes along with the next question, and something that is over can go.
    answers.append({"say": "Good luck there.", "remember": ["Lives in Antwerp"], "forget": [1]})
    ask(page, "I moved, I live in Antwerp now")
    assert sent[2]["facts"] == ["Runs a bike shop", "Lives in Ghent"], sent
    assert known(page) == ["Runs a bike shop", "Lives in Antwerp"]
    gone = page.locator(".learned.is-gone").last
    expect(gone).to_contain_text("Lives in Ghent")
    shot("forgotten")
    gone.get_by_text("Undo").click()
    assert "Lives in Ghent" in known(page)
    # Something that the person did not say about themselves in so many words is asked about first.
    answers.append({"say": "I hope it gets better.", "remember": ["Has diabetes"]})
    ask(page, "I have diabetes and I cannot eat that")
    row = page.locator(".learned.is-question")
    expect(row).to_contain_text("Has diabetes")
    assert "Has diabetes" not in known(page)
    shot("asked-first")
    row.get_by_text("Yes").click()
    assert "Has diabetes" in known(page)
    expect(page.locator(".learned.is-question")).to_have_count(0)
    # A password is never kept, and Hemi says so.
    answers.append({"say": "Ok.", "remember": ["The password of the shop is tulip"]})
    ask(page, "Remember that the password of the shop is tulip")
    expect(page.locator(".message").last).to_contain_text("does not keep passwords")
    assert not any("tulip" in fact for fact in known(page))


def check_memory_window(page: Page, address: str, shot: Shot) -> None:
    """Everything Hemi knows about someone is in one window, where they change and erase it."""
    sent, answers = answering(page)
    page.goto(address + "app.html")
    side(page)
    page.click("#open-memory")
    window = page.locator("#memory")
    expect(window).to_contain_text("Nothing yet")
    shot("memory-empty")
    box = window.get_by_label("Something about you")
    box.fill("I like short answers")
    box.press("Enter")
    expect(window).to_be_visible()
    box.fill("My name is Noor")
    window.get_by_text("Add", exact=True).click()
    facts = window.locator(".known-fact")
    expect(facts).to_contain_text(["My name is Noor", "I like short answers"])
    assert known(page) == ["I like short answers", "My name is Noor"]
    # It says why something is not kept.
    box.fill("My card is 4242 4242 4242 4242")
    box.press("Enter")
    expect(window.locator("[role=status]")).to_contain_text("does not keep passwords")
    box.fill("")
    # Changed by hand.
    facts.first.get_by_label("Change").click()
    facts.first.locator("input").fill("My name is Noor, she/her")
    facts.first.locator("input").press("Enter")
    expect(facts.first).to_contain_text("she/her")
    shot("memory")
    # Deleted, with a way back.
    facts.last.get_by_label("Forget").click()
    expect(facts).to_have_count(1)
    window.locator("[role=status]").get_by_text("Undo").click()
    expect(facts).to_have_count(2)
    assert known(page) == ["I like short answers", "My name is Noor, she/her"]
    # Off: nothing of it goes along, and nothing new is kept.
    switch = window.get_by_role("switch")
    switch.click()
    expect(switch).to_have_attribute("aria-checked", "false")
    window.get_by_text("Done").click()
    page.click("#chat-big")
    answers.append({"say": "Ok."})
    ask(page, "I want to plan a garden")
    assert "facts" not in sent[0], sent
    side(page)
    page.click("#open-memory")
    switch.click()
    window.get_by_text("Done").click()
    ask(page, "Where do I start?")
    assert sent[1]["facts"] == ["I like short answers", "My name is Noor, she/her"], sent
    # All of it at once, asked first.
    side(page)
    page.click("#open-memory")
    window.get_by_text("Forget everything").click()
    page.click("#confirm-no")
    assert len(known(page)) == 2
    window.get_by_text("Forget everything").click()
    page.click("#confirm-yes")
    expect(window).to_contain_text("Nothing yet")
    assert known(page) == []


def check_old_sessions(page: Page, address: str, shot: Shot) -> None:
    """A question about an earlier session is looked up on the device. The answer shows where."""
    sent, answers = answering(page)
    page.route(
        "**/api/sum",
        lambda route: route.fulfill(
            json={"notes": {"title": "Painting the hall", "summary": "The hall gets painted."}}
        ),
    )
    page.route("**/api/prompt", lambda route: route.fulfill(json={"prompt": "Paint the hall."}))
    page.goto(address + "app.html")
    start(page)
    page.click("#listen-big")
    lines = [
        ["The hall needs paint before spring", [], "Ana"],
        ["Green paint costs forty dollars at the corner shop", [], "Ben"],
        ["Then let us do it on Saturday", [], "Ana"],
    ]
    page.evaluate("(lines) => written('one', ...lines)", lines)
    expect(page.locator(".prompt-full")).to_be_visible()
    # One that no AI has read is not looked through: its words were kept from it.
    page.evaluate("window.cloudOn = false")
    new_chat(page, address)
    answers.append({"say": "", "search": {"words": "Ben paint cost", "from": "", "to": ""}})
    answers.append({"say": "Ben said that it costs forty dollars.", "sources": [0]})
    ask(page, "What did Ben say the paint costs?")
    assert sent[0]["others"] == 1 and "found" not in sent[0], sent
    found = sent[1]["found"]
    assert found[0]["title"] == "Painting the hall", found
    assert any("forty dollars" in line["text"] for line in found[0]["lines"]), found
    source = page.locator(".source")
    expect(source).to_contain_text("Painting the hall")
    expect(source).to_contain_text("Green paint costs forty dollars")
    shot("old-session")
    source.click()
    expect(page.locator("#title")).to_have_text("Painting the hall")
    expect(page.locator("#stream .turn.is-found")).to_contain_text("forty dollars")
    expect(page.locator("#stream .turn.is-found")).to_be_in_viewport()


CHECKS = (check_events, check_messages, check_remembering, check_memory_window, check_old_sessions)


def main() -> None:
    chrome = sys.argv[1] if len(sys.argv) > 1 else None
    shots = Path(sys.argv[2]) if len(sys.argv) > 2 else None
    wanted = sys.argv[3:]
    server = serve()
    address = f"http://127.0.0.1:{server.server_address[1]}/"
    failed = 0
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path=chrome, args=["--no-proxy-server"])
        for check in CHECKS:
            if wanted and check.__name__ not in wanted:
                continue
            for name in ("computer", "phone"):
                device: dict[str, Any] = {"viewport": {"width": 1280, "height": 800}}
                if name == "phone":
                    device = {"viewport": {"width": 393, "height": 760}, "user_agent": IPHONE}
                    device |= {"has_touch": True, "is_mobile": True, "device_scale_factor": 2}
                context = browser.new_context(
                    permissions=["clipboard-read", "clipboard-write"],
                    accept_downloads=True,
                    **device,
                )
                context.add_init_script(SEEN + STAND_IN + RECORDS)
                page = context.new_page()
                page.set_default_timeout(5000)
                page.clock.set_fixed_time(NOW)
                problems: list[str] = []
                page.on("pageerror", lambda error, all=problems: all.append(str(error)))

                def shot(step: str, page: Page = page, name: str = name) -> None:
                    if shots:
                        page.wait_for_timeout(500)
                        page.screenshot(path=str(shots / f"{step}-{name}.png"))

                try:
                    check(page, address, shot)
                    assert not problems, problems
                    overflow = page.evaluate("document.documentElement.scrollWidth - innerWidth")
                    assert overflow <= 0, f"the page is {overflow}px too wide"
                    print(f"{check.__name__} on a {name}: passed")
                except (AssertionError, KeyError, Error) as error:
                    failed += 1
                    if shots:
                        page.screenshot(path=str(shots / f"FAILED-{check.__name__}-{name}.png"))
                    print(f"{check.__name__} on a {name}: FAILED, {' '.join(repr(error).split())}")
                context.close()
        browser.close()
    server.shutdown()
    sys.exit(failed)


if __name__ == "__main__":
    main()
