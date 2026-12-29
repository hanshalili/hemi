"""Where sound comes from. Every source yields 16 kHz mono chunks stamped with a real time.

Audio stays in memory. Nothing here writes a file or logs what was heard.
"""

import queue
import time
import wave
from collections.abc import Callable, Iterator
from dataclasses import dataclass
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any

import numpy as np
from numpy.typing import NDArray

SAMPLE_RATE = 16_000
CHUNK_SAMPLES = 512
"""32 ms, the window the speech detector works in."""
MAX_WAITING_CHUNKS = 60 * SAMPLE_RATE // CHUNK_SAMPLES
"""If Hemi falls a minute behind, new sound is dropped instead of piling up in memory."""
MIC_SILENT_FOR = 3.0

type Samples = NDArray[np.float32]


class AudioError(Exception):
    """The sound cannot be used. The message is written for the owner."""


@dataclass(frozen=True, eq=False)
class Chunk:
    samples: Samples
    started_at: datetime
    """When the first sample was heard."""


def seconds(samples: int) -> timedelta:
    return timedelta(seconds=samples / SAMPLE_RATE)


def microphone(now: Callable[[], datetime], warn: Callable[[str], None]) -> Iterator[Chunk]:
    """Listen to the default microphone until the caller stops."""
    # Imported here because loading it needs an audio system, which test machines lack.
    import sounddevice  # pyright: ignore[reportMissingTypeStubs]

    waiting: queue.Queue[Chunk] = queue.Queue(MAX_WAITING_CHUNKS)

    def on_audio(data: NDArray[np.float32], _frames: int, _time: Any, _status: Any) -> None:
        # Runs on the audio thread, so it must not block. `listen` notices the gap in time.
        chunk = Chunk(data[:, 0].copy(), now() - seconds(len(data)))
        if not waiting.full():
            waiting.put_nowait(chunk)

    try:
        stream = sounddevice.InputStream(
            samplerate=SAMPLE_RATE,
            blocksize=CHUNK_SAMPLES,
            channels=1,
            dtype="float32",
            callback=on_audio,
        )
    except sounddevice.PortAudioError as error:
        raise AudioError(f"Hemi could not open a microphone: {error}") from error

    with stream:
        opened = time.monotonic()
        heard_anything = False
        while True:
            try:
                chunk = waiting.get(timeout=3)
            except queue.Empty:
                raise AudioError("The microphone stopped. Reconnect it and start again.") from None
            # macOS sends pure zeros, not an error, to an app without microphone permission.
            if not heard_anything:
                heard_anything = bool(chunk.samples.any())
                if not heard_anything and time.monotonic() - opened > MIC_SILENT_FOR:
                    warn(
                        "The microphone is sending only silence. Check that it isn't muted, and"
                        " that System Settings > Privacy & Security > Microphone allows the app"
                        " you started Hemi from."
                    )
                    heard_anything = True
            yield chunk


def recording(path: Path, started_at: datetime) -> Iterator[Chunk]:
    """Replay a WAV file as fast as the listener takes it."""
    try:
        with wave.open(str(path), "rb") as file:
            shape = (file.getframerate(), file.getnchannels(), file.getsampwidth())
            if shape != (SAMPLE_RATE, 1, 2):
                raise AudioError("The recording must be a 16 kHz, mono, 16-bit WAV file.")
            pcm = np.frombuffer(file.readframes(file.getnframes()), dtype="<i2")
    except (wave.Error, EOFError, OSError) as error:
        raise AudioError(f"Hemi could not read that recording: {error}") from error
    samples = pcm.astype(np.float32) / 32768
    for start in range(0, len(samples), CHUNK_SAMPLES):
        yield Chunk(samples[start : start + CHUNK_SAMPLES], started_at + seconds(start))
