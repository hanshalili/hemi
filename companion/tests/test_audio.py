import wave
from datetime import UTC, datetime
from pathlib import Path

import numpy as np
import pytest

from hemi.audio import SAMPLE_RATE, AudioError, recording

START = datetime(2027, 1, 4, 12, tzinfo=UTC)


def write_wav(path: Path, rate: int) -> Path:
    with wave.open(str(path), "wb") as file:
        file.setnchannels(1)
        file.setsampwidth(2)
        file.setframerate(rate)
        file.writeframes(np.full(rate, 16384, dtype="<i2").tobytes())
    return path


def test_a_recording_replays_completely(tmp_path: Path) -> None:
    chunks = list(recording(write_wav(tmp_path / "a.wav", SAMPLE_RATE), START))
    assert sum(len(c.samples) for c in chunks) == SAMPLE_RATE
    assert chunks[0].samples[0] == 0.5
    assert chunks[0].started_at == START < chunks[1].started_at


def test_a_recording_at_the_wrong_speed_is_refused(tmp_path: Path) -> None:
    with pytest.raises(AudioError, match="16 kHz"):
        list(recording(write_wav(tmp_path / "a.wav", 44_100), START))
