"""Build an app from a conversation the owner typed into the site.

The names in a typed conversation count as people who agreed, which is only true because the
owner typed it and said so. The words go to Claude, so nothing is sent until the owner confirms
that the speakers agreed. Only the page, which holds the site's key, can start a build or
answer an offer: that is how the site knows it is the owner.
"""

import queue
import threading
from collections.abc import Callable
from datetime import datetime
from pathlib import Path
from typing import Literal

from hemi.project import Project
from hemi.replay import TranscriptError, replay
from hemi.workshop import ClaudeError, Mind, Offer, Version, Workshop

type Send = Callable[[dict[str, object]], None]
type BuildState = Literal["idle", "reading", "asking", "building"]


class Builder:
    """Runs one build at a time and tells the page how it is going."""

    def __init__(
        self,
        new_mind: Callable[[], Mind],
        send: Send,
        now: Callable[[], datetime],
        new_folder: Callable[[datetime], Path],
    ) -> None:
        self._new_mind = new_mind
        self._send = send
        self._now = now
        self._new_folder = new_folder
        self._lock = threading.Lock()
        self._state: BuildState = "idle"
        self._answers: queue.Queue[bool] = queue.Queue()
        self._thread: threading.Thread | None = None
        self._pages: dict[int, str] = {}

    @property
    def state(self) -> BuildState:
        with self._lock:
            return self._state

    def start(self, text: str, speakers_agreed: bool) -> bool:
        """Begin reading the conversation. Refused without agreement, or while one is running."""
        if not speakers_agreed or not text.strip():
            return False
        with self._lock:
            if self._state != "idle":
                return False
            self._state = "reading"
            self._answers = queue.Queue()
            self._pages = {}
            self._thread = threading.Thread(target=self._run, args=(text,), daemon=True)
            self._thread.start()
        self._tell_state()
        return True

    def answer(self, yes: bool) -> bool:
        """The owner's answer to the offer on the page. Ignored unless an offer is waiting."""
        with self._lock:
            if self._state != "asking":
                return False
            self._state = "building" if yes else "reading"
        self._tell_state()
        self._answers.put(yes)
        return True

    def page(self, number: int) -> str | None:
        """A finished version, as a page that is safe to open."""
        with self._lock:
            return self._pages.get(number)

    def wait(self, timeout: float | None = None) -> None:
        thread = self._thread
        if thread:
            thread.join(timeout)

    def _set(self, state: BuildState) -> None:
        with self._lock:
            self._state = state
        self._tell_state()

    def _tell_state(self) -> None:
        self._send({"type": "build", "state": self.state})

    def _ask_owner(self, offer: Offer) -> bool:
        self._set("asking")
        self._send(
            {
                "type": "offer",
                "kind": offer.kind.value,
                "because": offer.because,
                "ideas": [idea.text for idea in offer.ideas.values()],
            }
        )
        return self._answers.get()

    def _run(self, text: str) -> None:
        projects: list[Project] = []
        started = self._now()

        def after_tick(workshop: Workshop, version: Version | None) -> None:
            if workshop.versions and not projects:
                projects.append(Project(self._new_folder(started)))
            for project in projects:
                project.sync(workshop.versions)
            with self._lock:
                self._pages = {
                    v.number: (project.folder / f"v{v.number}.html").read_text(encoding="utf-8")
                    for project in projects
                    for v in workshop.versions
                }
            if version:
                self._send(
                    {
                        "type": "version",
                        "number": version.number,
                        "title": version.app.title,
                        "folder": str(projects[0].folder.resolve()),
                        "credits": [
                            {
                                "idea": credit.idea.text,
                                "raised_by": list(credit.raised_by),
                                "built_on_by": list(credit.built_on_by),
                            }
                            for credit in version.credits
                        ],
                    }
                )
            if self.state == "building":
                self._set("reading")

        try:
            workshop = replay(
                text,
                self._new_mind(),
                self._ask_owner,
                started,
                after_tick,
                lambda message: self._send({"type": "notice", "text": message}),
            )
            self._send({"type": "finished", "versions": len(workshop.versions)})
        except (ClaudeError, TranscriptError, OSError) as error:
            # These messages are written for the owner. They do not quote the conversation.
            self._send({"type": "error", "text": str(error)})
        finally:
            self._set("idle")
