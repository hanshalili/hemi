"""The `hemi` command."""

import argparse
import shutil
import sys
import webbrowser
from collections.abc import Callable
from datetime import UTC, datetime
from pathlib import Path

from hemi.audio import AudioError, microphone, recording
from hemi.claude import Claude
from hemi.claude_code import ClaudeCode
from hemi.listening import Event, Heard, Preview, listen
from hemi.local_speech import ModelError, ParakeetTranscriber, SileroDetector, install_models
from hemi.project import Project
from hemi.replay import TranscriptError, replay
from hemi.speakers import UnknownSpeakers
from hemi.web import Sound, site
from hemi.workshop import ClaudeError, Offer, OfferKind, Version, Workshop

CLEAR_LINE = "\r\033[K"


def _now() -> datetime:
    return datetime.now(UTC)


def _say(message: str) -> None:
    print(message, file=sys.stderr, flush=True)


def _show(event: Event, live: bool) -> None:
    match event:
        case Preview(text=text) if live:
            # Keep to one line, showing the newest words, so the next update can replace it.
            width = shutil.get_terminal_size().columns - 3
            print(f"{CLEAR_LINE}… {text[-width:]}", end="", flush=True)
        case Heard(utterance=u):
            clock = u.started_at.astimezone().strftime("%H:%M:%S")
            speaker = u.person_id or u.diarization_label
            print(f"{CLEAR_LINE if live else ''}{clock}  {speaker}: {u.text}", flush=True)
        case _:
            pass


def _listen(file: Path | None) -> None:
    install_models(_say)
    _say("Waking up...")
    detector, transcriber = SileroDetector(), ParakeetTranscriber()
    if file:
        chunks = recording(file, _now())
    else:
        _say("● Hemi is listening. Tell the people around you. Press Control-C to stop.")
        _say("  Everything stays on this Mac, and Hemi saves nothing.\n")
        chunks = microphone(_now, _say)
    for event in listen(chunks, detector, transcriber, UnknownSpeakers):
        _show(event, live=sys.stdout.isatty())


def _site(port: int, browser: bool) -> None:
    transcribers: list[ParakeetTranscriber] = []

    def open_sound(say: Callable[[str], None]) -> Sound:
        install_models(say)
        if not transcribers:
            say("Waking up...")
            # Loading takes a few seconds, so the second start reuses the first one's model.
            transcribers.append(ParakeetTranscriber())
        return microphone(_now, say), SileroDetector(), transcribers[0]

    def new_folder(started: datetime) -> Path:
        return Path("data") / "builds" / started.astimezone().strftime("%Y-%m-%d-%H%M%S")

    try:
        server = site(port, open_sound, ClaudeCode, _now, new_folder)
    except OSError as error:
        raise AudioError(
            f"Hemi could not open its site on port {port}. It may already be open in another"
            " window. Close that one, or pick another number with --port."
        ) from error
    with server:
        _say(f"Hemi's site is open at {server.address}")
        _say("It works only on this Mac. Press Control-C here to close it.")
        if browser:
            webbrowser.open(server.address)
        try:
            server.serve_forever()
        finally:
            server.listener.stop()
            server.listener.wait(5)


def _recap(offer: Offer) -> str:
    lead = (
        "The group changed what the app is for. Start again with this?"
        if offer.kind is OfferKind.REWORK
        else f"It sounds like the plan is ready, because {offer.because}. Build this?"
    )
    return "\n".join([f"\n{lead}", *(f"  - {idea.text}" for idea in offer.ideas.values())])


def _ask_owner(offer: Offer) -> bool:
    _say(_recap(offer))
    return input("Only you can say yes. Build it? [y/N] ").strip().lower() in ("y", "yes")


def _build(transcript: Path, out: Path | None, through: str) -> None:
    text = transcript.read_text(encoding="utf-8")
    folder = out or Path("data") / "builds" / _now().astimezone().strftime("%Y-%m-%d-%H%M%S")
    if through == "api":
        mind = Claude()
        _say("The words in this file go to Anthropic's API, which may keep them for 30 days.")
    else:
        mind = ClaudeCode()
        _say(
            "The words in this file go to Claude through your Claude plan and its privacy settings."
        )
    if folder.exists():
        raise FileExistsError(f"{folder} already exists. Choose a new folder with --out.")
    projects: list[Project] = []

    def show(workshop: Workshop, result: Version | None) -> None:
        if workshop.versions and not projects:
            projects.append(Project(folder))
        for project in projects:
            project.sync(workshop.versions)
        if result:
            _say(f"Version {result.number} is ready: {folder / 'app.html'}")

    workshop = replay(text, mind, _ask_owner, _now(), show, _say)
    if workshop.versions:
        _say(f"\nOpen {folder / 'app.html'} in a browser.")
        _say("Who thought of what is in credits.md beside it.")
    else:
        _say("\nNothing was built.")


def main() -> int:
    parser = argparse.ArgumentParser(prog="hemi", description="A companion that listens.")
    commands = parser.add_subparsers(dest="command", required=True)
    command = commands.add_parser("listen", help="show a live transcript of what Hemi hears")
    command.add_argument("--file", type=Path, help="replay a 16 kHz mono WAV file instead")
    command = commands.add_parser("web", help="open Hemi's site, to listen without typing")
    command.add_argument("--port", type=int, default=4364, help="where the site opens")
    command.add_argument("--no-browser", action="store_true", help="do not open a browser")
    command = commands.add_parser("build", help="build the app a typed-out conversation describes")
    command.add_argument("transcript", type=Path, help="a text file of `Name: what they said`")
    command.add_argument("--out", type=Path, help="a new folder for the app (default data/builds/)")
    command.add_argument(
        "--through",
        choices=["plan", "api"],
        default="plan",
        help="plan: Claude Code and your Claude plan, no extra charge. api: billed by use",
    )
    args = parser.parse_args()
    try:
        if args.command == "web":
            _site(args.port, not args.no_browser)
        elif args.command == "build":
            _build(args.transcript, args.out, args.through)
        else:
            _listen(args.file)
    except KeyboardInterrupt:
        _say("\nHemi stopped.")
    except (AudioError, ModelError, ClaudeError, TranscriptError, OSError) as error:
        _say(f"\n{error}")
        return 1
    return 0
