"""Find who speaks when inside one speech segment."""

from dataclasses import dataclass
from pathlib import Path
from typing import Any, Protocol

import numpy as np
import onnxruntime  # pyright: ignore[reportMissingTypeStubs]
from numpy.typing import NDArray

from hemi.audio import SAMPLE_RATE, Samples

WINDOW = 10 * SAMPLE_RATE
FRAME = 270
"""Samples between two model frames."""
FIRST_FRAME = 495
"""The centre of the first model frame, in samples."""
SPEAKERS_IN_CLASS = np.array(
    [[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1], [1, 1, 0], [1, 0, 1], [0, 1, 1]], dtype=bool
)
"""The model picks one of seven classes per frame: nobody, one of three voices, or a pair."""
MIN_RUN_FRAMES = 12
"""About 0.2 seconds. A shorter change of speaker is treated as noise."""


@dataclass(frozen=True, eq=False)
class Piece:
    """A stretch of a segment spoken by one voice, or by several at once."""

    start: int
    end: int
    voices: tuple[int, ...]
    """Voice numbers, meaningful only inside this segment. More than one means overlap."""


class Splitter(Protocol):
    def split(self, samples: Samples) -> list[Piece]: ...


def pieces_from_activity(active: NDArray[np.bool_], length: int, offset: int) -> list[Piece]:
    """Turn a frames-by-voices grid into ordered pieces that cover the whole window.

    Silence is shared between its neighbours, so no word is cut off at the edge of a turn.
    """
    runs: list[tuple[int, int, tuple[int, ...]]] = []
    for i, row in enumerate(active):
        voices = tuple(int(v) for v in np.flatnonzero(row))
        if not voices:
            continue
        if runs and runs[-1][2] == voices:
            runs[-1] = (runs[-1][0], i + 1, voices)
        else:
            runs.append((i, i + 1, voices))

    kept: list[tuple[int, int, tuple[int, ...]]] = []
    for run in runs:
        if run[1] - run[0] < MIN_RUN_FRAMES and len(runs) > 1:
            continue
        if kept and kept[-1][2] == run[2]:
            kept[-1] = (kept[-1][0], run[1], run[2])
        else:
            kept.append(run)
    if not kept:
        return []

    edges = [0]
    for left, right in zip(kept, kept[1:], strict=False):
        edges.append(FIRST_FRAME + FRAME * (left[1] + right[0]) // 2)
    edges.append(length)
    return [
        Piece(offset + a, offset + b, run[2])
        for a, b, run in zip(edges, edges[1:], kept, strict=False)
        if a < b
    ]


class VoiceSplitter:
    """pyannote segmentation 3.0. MIT licence. Handles up to three voices in ten seconds."""

    def __init__(self, model: Path) -> None:
        options: Any = onnxruntime.SessionOptions()
        options.intra_op_num_threads = 1
        self._session: Any = onnxruntime.InferenceSession(str(model), options)

    def split(self, samples: Samples) -> list[Piece]:
        pieces: list[Piece] = []
        for number, start in enumerate(range(0, len(samples), WINDOW)):
            window = samples[start : start + WINDOW]
            # Voice numbers start again in each window, so keep the windows' numbers apart.
            for piece in pieces_from_activity(self._activity(window), len(window), start):
                voices = tuple(number * 3 + v for v in piece.voices)
                pieces.append(Piece(piece.start, piece.end, voices))
        return pieces

    def _activity(self, window: Samples) -> NDArray[np.bool_]:
        padded = np.zeros(WINDOW, dtype=np.float32)
        padded[: len(window)] = window
        scores = self._session.run(None, {"x": padded[None, None]})[0][0]
        frames = max(1, (len(window) - FIRST_FRAME) // FRAME)
        return SPEAKERS_IN_CLASS[np.argmax(scores[:frames], axis=1)]
