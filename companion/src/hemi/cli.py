"""The `hemi` command."""

import argparse
import shutil
import sys
from datetime import UTC, datetime
from pathlib import Path

from hemi.audio import AudioError, microphone, recording
from hemi.listening import Event, Heard, Preview, listen
from hemi.local_speech import ModelError, ParakeetTranscriber, SileroDetector, install_models
from hemi.speakers import UnknownSpeakers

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


def main() -> int:
    parser = argparse.ArgumentParser(prog="hemi", description="A companion that listens.")
    commands = parser.add_subparsers(required=True)
    command = commands.add_parser("listen", help="show a live transcript of what Hemi hears")
    command.add_argument("--file", type=Path, help="replay a 16 kHz mono WAV file instead")
    args = parser.parse_args()
    try:
        _listen(args.file)
    except KeyboardInterrupt:
        _say("\nHemi stopped listening.")
    except (AudioError, ModelError) as error:
        _say(f"\n{error}")
        return 1
    return 0
