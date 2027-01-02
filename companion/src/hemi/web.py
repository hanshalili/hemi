"""The Hemi site: a page on this computer that listens, shows the words and builds apps.

The site answers only on this computer and only to its own page. Words go from memory to the
open page and nowhere else. Nothing here writes them to a file or a log, and the server keeps
no transcript: a page that is closed or reloaded has lost what it showed. Building from a typed
conversation is separate, and is in `web_builds.py`.
"""

import json
import queue
import secrets
import threading
from collections.abc import Callable, Iterable, Iterator
from datetime import datetime
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from importlib import resources
from pathlib import Path
from typing import Any, ClassVar, Literal, cast

from hemi.audio import AudioError, Chunk
from hemi.listening import (
    ConversationEnded,
    Event,
    Heard,
    Preview,
    SpeechDetector,
    Transcriber,
    listen,
)
from hemi.local_speech import ModelError
from hemi.speakers import SpeakerTracker, UnknownSpeakers
from hemi.web_builds import Builder
from hemi.workshop import Mind

type Message = dict[str, object]
type State = Literal["idle", "starting", "listening"]
type Sound = tuple[Iterable[Chunk], SpeechDetector, Transcriber]
type OpenSound = Callable[[Callable[[str], None]], Sound]
"""Opens the microphone and the models. It is given a way to tell the owner what is happening."""

MAX_WAITING_MESSAGES = 1000
KEEP_ALIVE_SECONDS = 15.0
MAX_BODY_BYTES = 200_000
"""Room for a long typed conversation, and nothing bigger."""
FILES = {
    "/": ("app.html", "text/html; charset=utf-8"),
    "/hemi.css": ("hemi.css", "text/css; charset=utf-8"),
    "/hemi.js": ("hemi.js", "text/javascript; charset=utf-8"),
    "/library.js": ("library.js", "text/javascript; charset=utf-8"),
    "/choices.js": ("choices.js", "text/javascript; charset=utf-8"),
    "/notes.js": ("notes.js", "text/javascript; charset=utf-8"),
    "/chime.js": ("chime.js", "text/javascript; charset=utf-8"),
    "/action.js": ("action.js", "text/javascript; charset=utf-8"),
    "/claude.js": ("claude.js", "text/javascript; charset=utf-8"),
    "/example.js": ("example.js", "text/javascript; charset=utf-8"),
    "/chat.js": ("chat.js", "text/javascript; charset=utf-8"),
    "/feel.js": ("feel.js", "text/javascript; charset=utf-8"),
    "/first-version.js": ("first-version.js", "text/javascript; charset=utf-8"),
    "/projects.js": ("projects.js", "text/javascript; charset=utf-8"),
    "/sum.js": ("sum.js", "text/javascript; charset=utf-8"),
    "/tidy.js": ("tidy.js", "text/javascript; charset=utf-8"),
    "/tools.js": ("tools.js", "text/javascript; charset=utf-8"),
    "/cards.js": ("cards.js", "text/javascript; charset=utf-8"),
    "/draw.js": ("draw.js", "text/javascript; charset=utf-8"),
    "/look-back.js": ("look-back.js", "text/javascript; charset=utf-8"),
    "/match.js": ("match.js", "text/javascript; charset=utf-8"),
    "/memory.js": ("memory.js", "text/javascript; charset=utf-8"),
    "/memory-page.js": ("memory-page.js", "text/javascript; charset=utf-8"),
    "/bar.js": ("bar.js", "text/javascript; charset=utf-8"),
    "/bar.css": ("bar.css", "text/css; charset=utf-8"),
    "/hemi.svg": ("hemi.svg", "image/svg+xml"),
    "/hemi-icon.png": ("hemi-icon.png", "image/png"),
    "/hemi-touch.png": ("hemi-touch.png", "image/png"),
}
CONTENT_SECURITY_POLICY = "default-src 'self'; frame-ancestors 'none'; base-uri 'none'"
APP_SECURITY_POLICY = "frame-ancestors 'self'"
"""A built app brings its own, stricter policy. This one only stops other sites framing it."""


class Feed:
    """Hands each message to every open page. A page that stops reading is dropped."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._pages: set[queue.Queue[Message]] = set()

    def join(self) -> queue.Queue[Message]:
        page: queue.Queue[Message] = queue.Queue(MAX_WAITING_MESSAGES)
        with self._lock:
            self._pages.add(page)
        return page

    def leave(self, page: queue.Queue[Message]) -> None:
        with self._lock:
            self._pages.discard(page)

    def has(self, page: queue.Queue[Message]) -> bool:
        with self._lock:
            return page in self._pages

    def send(self, message: Message) -> None:
        with self._lock:
            for page in tuple(self._pages):
                try:
                    page.put_nowait(message)
                except queue.Full:
                    self._pages.discard(page)


def _messages(event: Event) -> list[Message]:
    match event:
        case Preview(text=text):
            return [{"type": "preview", "text": text}]
        case Heard(utterance=u):
            return [
                {
                    "type": "heard",
                    "id": u.id,
                    "conversation": u.conversation_id,
                    "speaker": u.person_id or "",
                    "at": u.started_at.isoformat(),
                    "text": u.text,
                }
            ]
        case ConversationEnded(utterances=utterances):
            # A name shown live was an early guess. These are the settled ones, and they can
            # add, change or take away a name.
            named: list[Message] = [
                {"type": "named", "id": u.id, "speaker": u.person_id or ""} for u in utterances
            ]
            return [*named, {"type": "ended"}]


def _until(chunks: Iterable[Chunk], stopped: threading.Event) -> Iterator[Chunk]:
    source = iter(chunks)
    try:
        for chunk in source:
            if stopped.is_set():
                return
            yield chunk
    finally:
        # Closing a generator runs its cleanup, which is what lets go of the microphone.
        close = getattr(source, "close", None)
        if close:
            close()


class Listener:
    """Starts and stops listening for the site. Only one microphone session runs at a time."""

    def __init__(
        self,
        open_sound: OpenSound,
        feed: Feed,
        new_speakers: Callable[[], SpeakerTracker] = UnknownSpeakers,
    ) -> None:
        self._open_sound = open_sound
        self._new_speakers = new_speakers
        self._feed = feed
        self._lock = threading.Lock()
        self._state: State = "idle"
        self._stopped = threading.Event()
        self._thread: threading.Thread | None = None

    @property
    def state(self) -> State:
        with self._lock:
            return self._state

    def start(self, everyone_agreed: bool) -> bool:
        """Begin listening. Refused unless the owner confirms that everyone present agreed."""
        if not everyone_agreed:
            return False
        with self._lock:
            if self._state != "idle":
                return True
            self._state = "starting"
            self._stopped = threading.Event()
            self._thread = threading.Thread(target=self._run, args=(self._stopped,), daemon=True)
            self._thread.start()
        self._tell_state()
        return True

    def stop(self) -> None:
        """Stop taking sound. Words already spoken are finished and shown first."""
        self._stopped.set()

    def wait(self, timeout: float | None = None) -> None:
        thread = self._thread
        if thread:
            thread.join(timeout)

    def _tell_state(self) -> None:
        self._feed.send({"type": "state", "state": self.state})

    def _run(self, stopped: threading.Event) -> None:
        try:
            chunks, detector, transcriber = self._open_sound(
                lambda text: self._feed.send({"type": "notice", "text": text})
            )
            if not stopped.is_set():
                with self._lock:
                    self._state = "listening"
                self._tell_state()
                sound = _until(chunks, stopped)
                for event in listen(sound, detector, transcriber, self._new_speakers):
                    for message in _messages(event):
                        self._feed.send(message)
        except (AudioError, ModelError) as error:
            # These messages are written for the owner and never contain what was heard.
            self._feed.send({"type": "error", "text": str(error)})
        finally:
            with self._lock:
                self._state = "idle"
            self._tell_state()


class Site(ThreadingHTTPServer):
    """The local server. `key` proves a request came from the page this server handed out."""

    daemon_threads = True
    allow_reuse_address = True

    def __init__(self, port: int, listener: Listener, builder: Builder, feed: Feed) -> None:
        super().__init__(("127.0.0.1", port), _Handler)
        self.listener = listener
        self.builder = builder
        self.feed = feed
        self.key = secrets.token_urlsafe(32)

    @property
    def address(self) -> str:
        return f"http://127.0.0.1:{self.server_address[1]}"


class _Handler(BaseHTTPRequestHandler):
    server: Site  # pyright: ignore[reportIncompatibleVariableOverride]
    protocol_version = "HTTP/1.1"
    _allowed_hosts: ClassVar[tuple[str, ...]] = ("127.0.0.1", "localhost")

    def log_message(self, format: str, *args: Any) -> None:
        # The address of the live feed carries the key, so requests are not written anywhere.
        pass

    def _from_this_computer(self) -> bool:
        # A web page elsewhere can point its own name at 127.0.0.1. Its name gives it away.
        port = self.server.server_address[1]
        names = {f"{host}:{port}" for host in self._allowed_hosts}
        if self.headers.get("Host") not in names:
            return False
        origin = self.headers.get("Origin")
        return origin is None or origin in {f"http://{name}" for name in names}

    def _reply(
        self,
        status: HTTPStatus,
        body: bytes = b"",
        kind: str = "text/plain",
        policy: str = CONTENT_SECURITY_POLICY,
    ) -> None:
        self.send_response(status)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Security-Policy", policy)
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self) -> None:
        if not self._from_this_computer():
            return self._reply(HTTPStatus.FORBIDDEN)
        path, _, query = self.path.partition("?")
        if path == "/events":
            if not secrets.compare_digest(query, f"key={self.server.key}"):
                return self._reply(HTTPStatus.FORBIDDEN)
            return self._events()
        if path.startswith("/app/"):
            number = path.removeprefix("/app/")
            page = self.server.builder.page(int(number)) if number.isdecimal() else None
            if page is None:
                return self._reply(HTTPStatus.NOT_FOUND)
            kind = "text/html; charset=utf-8"
            return self._reply(HTTPStatus.OK, page.encode(), kind, APP_SECURITY_POLICY)
        if path not in FILES:
            return self._reply(HTTPStatus.NOT_FOUND)
        name, kind = FILES[path]
        body = resources.files("hemi").joinpath("site", name).read_bytes()
        if path == "/":
            body = body.replace(b"{{key}}", self.server.key.encode())
        self._reply(HTTPStatus.OK, body, kind)

    def do_POST(self) -> None:
        key = self.headers.get("X-Hemi-Key", "")
        if not self._from_this_computer() or not secrets.compare_digest(key, self.server.key):
            return self._reply(HTTPStatus.FORBIDDEN)
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            return self._reply(HTTPStatus.BAD_REQUEST)
        if not 0 <= length <= MAX_BODY_BYTES:
            return self._reply(HTTPStatus.REQUEST_ENTITY_TOO_LARGE)
        try:
            parsed: Any = json.loads(self.rfile.read(length) or b"{}")
        except ValueError:
            return self._reply(HTTPStatus.BAD_REQUEST)
        asked = cast(dict[str, object], parsed) if isinstance(parsed, dict) else {}
        if self.path == "/api/start":
            if not self.server.listener.start(everyone_agreed=asked.get("everyone_agreed") is True):
                return self._reply(HTTPStatus.CONFLICT, b"Everyone has to agree first.")
        elif self.path == "/api/stop":
            self.server.listener.stop()
        elif self.path == "/api/build":
            text = asked.get("text")
            agreed = asked.get("speakers_agreed") is True
            if not isinstance(text, str) or not self.server.builder.start(text, agreed):
                return self._reply(
                    HTTPStatus.CONFLICT,
                    b"Hemi builds one conversation at a time, from speakers who agreed.",
                )
        elif self.path == "/api/answer":
            if not self.server.builder.answer(asked.get("yes") is True):
                return self._reply(HTTPStatus.CONFLICT, b"Nothing is waiting for an answer.")
        else:
            return self._reply(HTTPStatus.NOT_FOUND)
        self._reply(HTTPStatus.NO_CONTENT)

    def _events(self) -> None:
        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Connection", "close")
        self.end_headers()
        self.close_connection = True
        page = self.server.feed.join()
        try:
            self._send({"type": "state", "state": self.server.listener.state})
            self._send({"type": "build", "state": self.server.builder.state})
            while self.server.feed.has(page):
                try:
                    self._send(page.get(timeout=KEEP_ALIVE_SECONDS))
                except queue.Empty:
                    self.wfile.write(b": still here\n\n")
                    self.wfile.flush()
        except OSError:
            # The page was closed.
            pass
        finally:
            self.server.feed.leave(page)

    def _send(self, message: Message) -> None:
        self.wfile.write(f"data: {json.dumps(message)}\n\n".encode())
        self.wfile.flush()


def site(
    port: int,
    open_sound: OpenSound,
    new_mind: Callable[[], Mind],
    now: Callable[[], datetime],
    new_folder: Callable[[datetime], Path],
) -> Site:
    """Make the site without serving it yet. Port 0 picks any free port."""
    feed = Feed()
    builder = Builder(new_mind, feed.send, now, new_folder)
    return Site(port, Listener(open_sound, feed), builder, feed)
