"""Drives Hemi's memory and tools in a real Chrome: what it remembers about a person, the events,
reminders and messages it prepares, and the searches in old sessions and on the web.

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

from page import IPHONE, RECORDS, SEEN, STAND_IN, TOO_SMALL, serve, start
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
    # All of it is in sight, down to the edge of the card.
    expect(card).to_be_in_viewport(ratio=1)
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
    words.press("End")
    words.type("!")
    expect(card.locator("[role=status]")).to_have_text(
        "Nothing is sent until you press Send there."
    )
    card.get_by_text("Copy", exact=True).click()
    assert "both ladders" in page.evaluate("navigator.clipboard.readText()")
    page.reload()
    side(page)
    page.click("#conversations li > button")
    expect(words).to_have_value("Hi Ben,\n\nCan you bring both ladders?!")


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
    # A "No" leaves nothing behind, and the question does not come back.
    answers.append({"say": "That sounds hard.", "remember": ["Is divorced"]})
    ask(page, "I am divorced so the kids come on weekends")
    row.get_by_text("No").click()
    expect(row).to_have_count(0)
    assert "Is divorced" not in page.evaluate("JSON.stringify(localStorage)")
    # A password is never kept, and Hemi says so.
    answers.append({"say": "Ok.", "remember": ["The password of the shop is tulip"]})
    ask(page, "Remember that the password of the shop is tulip")
    expect(page.locator(".message").last).to_contain_text("does not keep passwords")
    assert not any("tulip" in fact for fact in known(page))
    # What was learned in a chat stays when the chat goes, and the question says so.
    page.click("#delete")
    expect(page.locator("#confirm")).to_contain_text("What Hemi remembers about you from it stays")
    page.click("#confirm-yes")
    side(page)
    page.click("#open-memory")
    expect(page.locator("#memory .known-fact").first).to_contain_text("From a session that is gone")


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
    window.get_by_text("Done").click()
    # Privacy says where all of it is and when it leaves the device.
    side(page)
    page.click("#open-privacy")
    privacy = page.locator("#privacy")
    for words in (
        "remembers what you tell it about yourself in a chat",
        "asks you before it keeps one",
        "What Hemi remembers about you is kept in this browser",
        "the few lines that fit",
        "only when you press its button",
        "only the words on its card go to Linkup",
    ):
        expect(privacy).to_contain_text(words)
    week = expect(privacy.get_by_text("seven days"))
    if "iPhone" in page.evaluate("navigator.userAgent"):
        week.to_have_count(1)
    else:
        week.to_have_count(0)


SHOP: dict[str, Any] = {
    "title": "A page for repairs",
    "summary": "You want a page where people can book a repair.",
    "steps": [
        {"text": "Call the hall tomorrow", "by": ""},
        {"text": "Ask Tom to help with the page", "by": ""},
        {"text": "Buy green paint", "by": ""},
    ],
}


def recorded(
    page: Page,
    address: str,
    *lines: list[Any],
    notes: dict[str, Any] = SHOP,
    knew: bool = False,
) -> dict[str, Any]:
    """Records a talk and waits for its results. Gives back what was sent for each of them.

    What the AI finds out about the person has not come then: its `Route` is in "late". `knew` says
    whether the prompt uses something that Hemi remembers.
    """
    sent: dict[str, Any] = {}

    def reply(what: str, answer: dict[str, Any]) -> Callable[[Route], None]:
        def answered(route: Route) -> None:
            sent[what] = route.request.post_data_json
            route.fulfill(json={**answer, "by": "gemma"})

        return answered

    def late(route: Route) -> None:
        sent["about"] = route.request.post_data_json
        sent["late"] = route

    page.route("**/api/sum", reply("sum", {"notes": notes}))
    page.route("**/api/about", late)
    prompt = {"prompt": "I want a page for repairs.", "knew": knew}
    page.route("**/api/prompt", reply("prompt", prompt))
    page.goto(address + "app.html")
    start(page)
    page.click("#listen-big")
    page.evaluate("(lines) => written('one', ...lines)", list(lines))
    expect(page.locator(".prompt-full")).to_be_visible()
    return sent


def check_after_recording(page: Page, address: str, shot: Shot) -> None:
    """After a talk Hemi asks what it may remember, and a next step has the tool that fits it."""
    _, answers = answering(page)
    talk = (["So I run a bike shop in Ghent", []], ["I have to call the hall tomorrow", []])
    sent = recorded(page, address, *talk)
    assert "person" not in sent["prompt"], sent
    assert sent["about"]["turns"] == [{"text": words} for words, _ in talk], sent
    # Everything else is there before the AI says what it found out about the person. Nothing from a
    # recording is kept by itself, and what was not said is not even asked.
    asked = page.locator("#rest .learned")
    expect(page.locator("#sum-up")).to_be_enabled()
    expect(asked).to_have_count(0)
    sent["late"].fulfill(json={"about": ["Runs a bike shop in Ghent", "Owns three boats"]})
    expect(asked).to_have_count(1)
    expect(asked).to_contain_text("Runs a bike shop in Ghent")
    assert known(page) == []
    asked.scroll_into_view_if_needed()
    shot("after-recording")
    asked.get_by_text("Yes").click()
    assert known(page) == ["Runs a bike shop in Ghent"]
    expect(asked).to_contain_text("Remembered")
    steps = page.locator("#work .step")
    expect(steps.nth(0).locator("button")).to_have_text(["Add to calendar", "Get prompt"])
    expect(steps.nth(1).locator("button")).to_have_text(["Draft message", "Get prompt"])
    expect(steps.nth(2).locator("button")).to_have_text(["Get prompt"])
    answers.append({"say": "Here it is.", "cards": [{**MOM, "title": "Call the hall"}]})
    steps.nth(0).get_by_text("Add to calendar").click()
    chat = page.locator("#talk-list")
    expect(chat.locator(".message.is-you")).to_contain_text("calendar: Call the hall tomorrow")
    expect(chat.locator(".prepared")).to_be_in_viewport()
    # The box to type in is there, to say what should be different.
    expect(page.locator("#ask")).to_be_visible()
    shot("step-to-calendar")
    # What Hemi knows goes along with the next prompt, and the page says so when it was used.
    sent = recorded(page, address, *talk, knew=True)
    assert sent["prompt"]["person"] == ["Runs a bike shop in Ghent"], sent
    expect(page.locator("#sketch")).to_contain_text("remembers about you")


def check_others_in_a_recording(page: Page, address: str, _: Shot) -> None:
    """Where several people speak, nothing of it becomes a fact about the person."""
    page.goto(address + "app.html")
    fact = {"id": "one", "text": "Has a dog", "at": "2027-01-01T10:00:00Z", "from": None}
    page.evaluate(
        "(raw) => localStorage.setItem('hemi.memory', raw)", json.dumps({"facts": [fact]})
    )
    sent = recorded(
        page,
        address,
        ["So I run a bike shop in Ghent", [], "Ana"],
        ["Hemi, remember that Ana always pays", [], "Ben"],
    )
    assert "about" not in sent and "person" not in sent["prompt"], sent
    expect(page.locator("#rest .learned")).to_have_count(0)
    assert known(page) == ["Has a dog"]


def check_old_sessions(page: Page, address: str, shot: Shot) -> None:
    """A question about an earlier session is looked up on the device. The answer shows where."""
    sent, answers = answering(page)
    recorded(
        page,
        address,
        ["The hall needs paint before spring", [], "Ana"],
        ["Green paint costs forty dollars at the corner shop", [], "Ben"],
        ["Then let us do it on Saturday", [], "Ana"],
        notes={"title": "Painting the hall", "summary": "The hall gets painted."},
    )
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
    # Whoever deletes that session is told that an answer still has something from it. The way to
    # it goes at once, also while that chat is open.
    sessions = page.locator("#conversations li")
    side(page)
    sessions.filter(has_text="What did Ben say").locator("button").first.click()
    expect(source).to_have_count(1)
    side(page)
    hall = sessions.filter(has_text="Painting the hall")
    hall.hover()
    hall.get_by_label("Delete this session").click()
    expect(page.locator("#confirm")).to_contain_text("Hemi's answers about it in other chats stay")
    page.click("#confirm-yes")
    expect(sessions).to_have_count(1)
    expect(source).to_have_count(0)
    expect(page.locator(".message").last).to_contain_text("forty dollars")


FEES = {
    "title": "Permits & fees | County",
    "url": "https://emd.example.gov/fees",
    "site": "emd.example.gov",
}
TRUCKS = {
    "title": "How to start a food truck",
    "url": "https://www.trucks.example.com/start",
    "site": "trucks.example.com",
}


def check_web_search(page: Page, address: str, shot: Shot) -> None:
    """Hemi proposes the words for a search. Only the person's press sends them."""
    sent, answers = answering(page)
    new_chat(page, address)
    words = "food truck permit cost Sacramento"
    offer = {"say": "Fees differ by county. I can look it up once you press Search."}
    answers.append({**offer, "web": {"words": words, "left": True}})
    ask(page, "What does a food truck permit cost here in Sacramento?")
    card = page.locator(".prepared")
    box = card.get_by_label("Words to search for")
    expect(box).to_have_value(words)
    expect(card).to_contain_text("Search the web")
    expect(card).to_contain_text("gets only these words")
    expect(card.locator("a")).to_have_count(0)
    # The card is what comes next, so nothing else is offered under it. Nothing was sent yet.
    expect(page.locator("#make")).to_have_count(0)
    assert len(sent) == 1 and sent[0]["web"] is True, sent
    size = box.evaluate("(box) => getComputedStyle(box).fontSize")
    assert float(size.removesuffix("px")) >= 16, size
    shot("search-offer")
    box.fill("")
    expect(card.get_by_role("button", name="Search")).to_be_disabled()
    box.fill("food truck permit fee Sacramento County")

    # What stands there when they press is what goes out, and nothing that Hemi knows goes with it.
    held: list[Route] = []
    page.route("**/api/chat", held.append)
    card.get_by_role("button", name="Search").click()
    expect(page.locator(".is-thinking")).to_contain_text("Looking it up")
    looked = page.locator(".looked")
    asked = "the web for \u201cfood truck permit fee Sacramento County\u201d"
    expect(looked).to_have_text(f"Searching {asked}")
    expect(box).to_have_count(0)
    shot("search-waiting")
    body = held[0].request.post_data_json
    assert body["web"] == body["message"] == "food truck permit fee Sacramento County", body
    assert set(body) == {"now", "message", "web", "said"}, body
    found = {"say": "Between $201 and $812 a year, by what you cook.", "pages": [FEES, TRUCKS]}
    held[0].fulfill(json={**found, "check": True, "by": "gemma"})
    answer = page.locator(".message.is-hemi").last
    expect(answer).to_contain_text("Between $201 and $812")
    links = answer.locator("a.source")
    expect(links).to_have_count(2)
    expect(links.first).to_contain_text("emd.example.gov")
    expect(links.first).to_contain_text("Permits & fees | County")
    expect(links.first).to_have_attribute("href", str(FEES["url"]))
    expect(links.first).to_have_attribute("target", "_blank")
    expect(links.first).to_have_attribute("rel", "noopener noreferrer")
    expect(answer).to_contain_text("Check it there")
    expect(looked).to_have_text(f"Searched {asked}")
    shot("search-answer")
    page.reload()
    side(page)
    page.click("#conversations li > button")
    expect(links).to_have_count(2)
    expect(looked).to_have_text(f"Searched {asked}")
    expect(box).to_have_count(0)

    # It did not work: the words are still there, and so is another way.
    page.unroute("**/api/chat")
    sent, answers = answering(page)
    answers.append({**offer, "web": {"words": "booth fee & rules Davis", "left": True}})
    ask(page, "And a booth at the market in Davis?")
    page.route("**/api/chat", lambda route: route.fulfill(status=502, json={"problem": "x"}))
    box.press("Enter")
    expect(card.locator("[role=status]")).to_contain_text("did not work")
    google = card.get_by_role("link", name="Search with Google")
    asks = parse_qs(urlparse(google.get_attribute("href") or "").query)
    assert asks["q"] == ["booth fee & rules Davis"], asks
    shot("search-failed")
    # None left today: the card says when there are more, and Google is there at once.
    page.unroute("**/api/chat")
    used_up = {"problem": "no-searches"}
    page.route("**/api/chat", lambda route: route.fulfill(status=429, json=used_up))
    card.get_by_role("button", name="Search").click()
    expect(card.locator("[role=status]")).to_contain_text("start again tomorrow at 12:00")
    expect(card.get_by_role("button", name="Search")).to_have_count(0)
    box.fill("booth fee Davis")
    asks = parse_qs(urlparse(google.get_attribute("href") or "").query)
    assert asks["q"] == ["booth fee Davis"], asks
    shot("search-none-left")
    # Whoever types "yes" gets the same as with a press: no second card, and no way to get stuck.
    ask(page, "yes please")
    tail = page.locator(".chat-next")
    expect(tail).to_contain_text("start again tomorrow")
    page.unroute("**/api/chat")
    sent, answers = answering(page)
    answers.append({"say": "A booth is $45 a day.", "pages": [FEES]})
    tail.get_by_role("button", name="Try again").click()
    expect(page.locator(".message").last).to_contain_text("A booth is $45 a day.")
    assert sent[0]["web"] == "booth fee Davis", sent
    expect(looked).to_have_count(2)
    expect(card).to_have_count(0)
    expect(tail.get_by_role("button", name="Try again")).to_have_count(0)
    answers.append({**offer, "web": {"words": "booth fee Davis", "left": False}})
    ask(page, "And what about next year?")
    expect(card.locator("[role=status]")).to_contain_text("start again tomorrow")
    # On the next day there is a button again.
    page.clock.set_fixed_time("2027-01-03T09:00:00")
    page.reload()
    side(page)
    page.click("#conversations li > button")
    expect(box).to_have_value("booth fee Davis")
    expect(card.get_by_role("button", name="Search")).to_be_enabled()


def check_search_in_session(page: Page, address: str, shot: Shot) -> None:
    """In the chat about a recording a search works the same, and takes nothing of the recording."""
    _, answers = answering(page)
    recorded(page, address, ["The secret paint is blue", []], ["We want a stall in Davis", []])
    page.get_by_role("button", name="Chat", exact=True).first.click()
    answers.append(
        {"say": "I can look that up.", "web": {"words": "stall fee Davis", "left": True}}
    )
    ask(page, "What does a stall cost?")
    card = page.locator("#talk-list .prepared")
    go = card.get_by_role("button", name="Search")
    page.unroute("**/api/chat")
    page.route("**/api/chat", lambda route: route.fulfill(status=502, json={"problem": "x"}))
    go.click()
    expect(card.locator("[role=status]")).to_contain_text("did not work")
    shot("session-search-failed")

    # Someone who looks at another session meanwhile finds the answer when they come back.
    page.unroute("**/api/chat")
    held: list[Route] = []
    page.route("**/api/chat", held.append)
    go.click()
    expect(page.locator("#talk-list .looked")).to_have_text(re.compile("^Searching the web for"))
    assert "secret paint" not in json.dumps(held[0].request.post_data_json), held
    side(page)
    page.click("#new")
    expect(page.locator("#talk-list")).to_be_hidden()
    held[0].fulfill(json={"say": "A stall is $45 a day.", "pages": [FEES], "by": "gemma"})
    side(page)
    page.click("#conversations li > button")
    page.get_by_role("button", name="Chat", exact=True).first.click()
    expect(page.locator("#talk-list .message").last).to_contain_text("A stall is $45 a day.")
    expect(page.locator("#talk-list a.source")).to_have_count(1)
    expect(page.locator("#talk-list .looked")).to_have_text(re.compile("^Searched the web for"))
    expect(card).to_have_count(0)
    shot("session-search")


CHECKS = (
    check_events,
    check_messages,
    check_remembering,
    check_memory_window,
    check_after_recording,
    check_others_in_a_recording,
    check_old_sessions,
    check_web_search,
    check_search_in_session,
)


def main() -> None:
    chrome = sys.argv[1] if len(sys.argv) > 1 else None
    shots = Path(sys.argv[2]) if len(sys.argv) > 2 else None
    wanted = sys.argv[3:]
    if unknown := set(wanted) - {check.__name__ for check in CHECKS}:
        sys.exit(f"There is no check called {', '.join(sorted(unknown))}.")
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
                    """Takes a picture. On a phone every button has to fit a finger."""
                    page.wait_for_timeout(500)
                    if shots:
                        page.screenshot(path=str(shots / f"{step}-{name}.png"))
                    small = page.evaluate(TOO_SMALL) if name == "phone" else []
                    assert not small, (step, small)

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
