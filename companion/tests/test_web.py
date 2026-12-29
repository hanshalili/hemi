import json
import threading
import urllib.error
import urllib.request
from collections.abc import Callable, Iterator
from datetime import UTC, datetime
from http.client import HTTPResponse

import numpy as np
import pytest

from hemi.audio import CHUNK_SAMPLES, SAMPLE_RATE, AudioError, Chunk, Samples, seconds
from hemi.speakers import SpeakerTracker, SpeakerTurn, SpeechSegment, UnknownSpeakers
from hemi.web import Feed, Listener, Site, Sound, site

START = datetime(2027, 1, 4, 12, tzinfo=UTC)


class LoudIsSpeech:
    """Any chunk with sound in it is speech, and one silent chunk ends the segment."""

    def __init__(self) -> None:
        self.position = 0
        self.open: list[Samples] = []

    def accept(self, samples: Samples) -> list[tuple[int, Samples]]:
        ended: list[tuple[int, Samples]] = []
        if samples.any():
            self.open.append(samples)
        else:
            ended = self._close()
        self.position += len(samples)
        return ended

    def speaking(self) -> bool:
        return bool(self.open)

    def current(self) -> Samples:
        return np.concatenate(self.open)

    def finish(self) -> list[tuple[int, Samples]]:
        ended = self._close()
        self.position = 0
        return ended

    def _close(self) -> list[tuple[int, Samples]]:
        if not self.open:
            return []
        speech = np.concatenate(self.open)
        self.open = []
        return [(self.position - len(speech), speech)]


class SaysHello:
    def transcribe(self, samples: Samples) -> str:
        return "hello there"


class Room:
    """A pretend microphone. It says one thing, then stays quiet until the test lets it end."""

    def __init__(self, fails: str = "") -> None:
        self.opened = 0
        self.released = threading.Event()
        self.fails = fails

    def open(self, say: Callable[[str], None]) -> Sound:
        self.opened += 1
        if self.fails:
            raise AudioError(self.fails)
        say("Waking up...")
        return self._chunks(), LoudIsSpeech(), SaysHello()

    def _chunks(self) -> Iterator[Chunk]:
        position = 0
        try:
            while True:
                level = 0.5 if position < SAMPLE_RATE else 0.0
                samples = np.full(CHUNK_SAMPLES, level, dtype=np.float32)
                yield Chunk(samples, START + seconds(position))
                position += CHUNK_SAMPLES
        finally:
            self.released.set()


class NamesLate:
    """Guesses a name while people talk, and settles on another when the conversation ends."""

    def turns(self, segment: SpeechSegment) -> list[SpeakerTurn]:
        return [SpeakerTurn(0, len(segment.samples), "turn 1", "ada")]

    def people(self) -> dict[str, str | None]:
        return {"turn 1": "grace"}


def listening(
    room: Room, new_speakers: Callable[[], SpeakerTracker] = UnknownSpeakers
) -> tuple[Listener, Callable[[str], dict[str, str]]]:
    feed = Feed()
    page = feed.join()

    def next_of(kind: str) -> dict[str, str]:
        while True:
            message = page.get(timeout=5)
            if message["type"] == kind:
                return message

    return Listener(room.open, feed, new_speakers), next_of


def test_the_page_shows_what_was_said() -> None:
    room = Room()
    listener, next_of = listening(room)
    assert listener.start(everyone_agreed=True)
    heard = next_of("heard")
    assert heard["text"] == "hello there"
    assert heard["at"] == START.isoformat()
    listener.stop()
    listener.wait(5)


def test_listening_does_not_start_until_everyone_agreed() -> None:
    room = Room()
    listener, _ = listening(room)
    assert not listener.start(everyone_agreed=False)
    assert listener.state == "idle"
    assert room.opened == 0


def test_an_unrecognised_voice_is_given_no_name() -> None:
    listener, next_of = listening(Room())
    listener.start(everyone_agreed=True)
    assert next_of("heard")["speaker"] == ""
    listener.stop()
    listener.wait(5)


def test_a_name_guessed_live_is_corrected_when_the_conversation_ends() -> None:
    listener, next_of = listening(Room(), NamesLate)
    listener.start(everyone_agreed=True)
    heard = next_of("heard")
    assert heard["speaker"] == "ada"
    listener.stop()
    settled = next_of("named")
    assert (settled["id"], settled["speaker"]) == (heard["id"], "grace")
    listener.wait(5)


def test_stopping_lets_go_of_the_microphone() -> None:
    room = Room()
    listener, next_of = listening(room)
    listener.start(everyone_agreed=True)
    next_of("heard")
    listener.stop()
    listener.wait(5)
    assert room.released.is_set()
    assert listener.state == "idle"


def test_a_second_start_does_not_open_a_second_microphone() -> None:
    room = Room()
    listener, next_of = listening(room)
    listener.start(everyone_agreed=True)
    next_of("heard")
    listener.start(everyone_agreed=True)
    listener.stop()
    listener.wait(5)
    assert room.opened == 1


def test_a_microphone_problem_is_explained_and_listening_ends() -> None:
    listener, next_of = listening(Room(fails="Hemi could not open a microphone."))
    listener.start(everyone_agreed=True)
    assert next_of("error")["text"] == "Hemi could not open a microphone."
    listener.wait(5)
    assert listener.state == "idle"


def test_a_page_that_stops_reading_is_dropped() -> None:
    feed = Feed()
    page = feed.join()
    for _ in range(page.maxsize + 1):
        feed.send({"type": "preview", "text": "words"})
    assert not feed.has(page)


@pytest.fixture
def served() -> Iterator[Site]:
    server = site(0, Room().open)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    yield server
    server.listener.stop()
    server.shutdown()
    server.server_close()


def ask(
    server: Site, path: str, headers: dict[str, str] | None = None, body: bytes | None = None
) -> HTTPResponse:
    request = urllib.request.Request(server.address + path, data=body, headers=headers or {})
    return urllib.request.urlopen(request, timeout=5)


def refused(server: Site, path: str, headers: dict[str, str], body: bytes | None = None) -> int:
    with pytest.raises(urllib.error.HTTPError) as error:
        ask(server, path, headers, body)
    return error.value.code


def test_the_site_answers_only_on_this_computer(served: Site) -> None:
    assert served.server_address[0] == "127.0.0.1"


def test_the_page_carries_its_key_and_loads_nothing_from_elsewhere(served: Site) -> None:
    response = ask(served, "/")
    assert served.key in response.read().decode()
    assert "default-src 'self'" in response.headers["Content-Security-Policy"]
    for path in ("/hemi.css", "/hemi.js", "/hemi.svg"):
        assert ask(served, path).status == 200


def test_another_website_cannot_reach_the_site_by_renaming_itself(served: Site) -> None:
    assert refused(served, "/", {"Host": "evil.example"}) == 403


def test_starting_needs_the_pages_key(served: Site) -> None:
    body = json.dumps({"everyone_agreed": True}).encode()
    assert refused(served, "/api/start", {}, body) == 403
    assert refused(served, "/api/start", {"X-Hemi-Key": "guess"}, body) == 403
    assert served.listener.state == "idle"


def test_another_website_cannot_start_listening_even_with_the_key(served: Site) -> None:
    headers = {"X-Hemi-Key": served.key, "Origin": "https://evil.example"}
    body = json.dumps({"everyone_agreed": True}).encode()
    assert refused(served, "/api/start", headers, body) == 403
    assert served.listener.state == "idle"


def test_the_site_refuses_to_start_without_agreement(served: Site) -> None:
    assert refused(served, "/api/start", {"X-Hemi-Key": served.key}, b"{}") == 409
    assert served.listener.state == "idle"


def test_the_live_feed_needs_the_pages_key(served: Site) -> None:
    assert refused(served, "/events?key=guess", {}) == 403


def test_the_page_follows_a_session_from_start_to_stop(served: Site) -> None:
    feed = ask(served, f"/events?key={served.key}")

    def next_of(kind: str) -> dict[str, str]:
        while True:
            line = feed.readline().decode()
            if line.startswith("data: "):
                message: dict[str, str] = json.loads(line[6:])
                if message["type"] == kind:
                    return message

    assert next_of("state")["state"] == "idle"
    headers = {"X-Hemi-Key": served.key}
    ask(served, "/api/start", headers, json.dumps({"everyone_agreed": True}).encode())
    assert next_of("heard")["text"] == "hello there"
    ask(served, "/api/stop", headers, b"")
    while next_of("state")["state"] != "idle":
        pass
    feed.close()
