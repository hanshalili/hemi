import pytest

from hemi.actions import Effect, Origin, Tool, Verdict, authorize

NOTE = Tool(name="save_note", effect=Effect.PRIVATE)
EMAIL = Tool(name="send_email", effect=Effect.OUTWARD)


@pytest.mark.parametrize(
    ("tool", "origin", "verdict"),
    [
        (NOTE, Origin.OWNER_REQUEST, Verdict.RUN),
        (NOTE, Origin.HEMI_SUGGESTION, Verdict.RUN),
        (NOTE, Origin.OVERHEARD, Verdict.REFUSE),
        (EMAIL, Origin.OWNER_REQUEST, Verdict.ASK),
        (EMAIL, Origin.HEMI_SUGGESTION, Verdict.ASK),
        (EMAIL, Origin.OVERHEARD, Verdict.REFUSE),
    ],
)
def test_authorize(tool: Tool, origin: Origin, verdict: Verdict) -> None:
    assert authorize(tool, origin) is verdict
