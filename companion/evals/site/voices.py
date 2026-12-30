"""Tries voice samples and speaker names in a real Chrome, with a recording as the microphone.

    cd evals/speakers && npm install
    uv run --with playwright python evals/site/voices.py VOICES_FOLDER [path/to/chrome]

Chrome plays a WAV file into the page as if it were the microphone, so the real capture code,
the real voice model and the real storage all run. Two things are stand-ins, because the test
machine cannot download them: the speech detector listens for loudness, and the transcriber
writes how long each turn was instead of its words. The voices come from the public VOiCES
recordings and "Maya" is a made-up name for one of them.
"""

import functools
import http.server
import sys
import tempfile
import threading
import wave
from pathlib import Path

import numpy as np
from playwright.sync_api import BrowserContext, Playwright, Route, expect, sync_playwright

sys.path.insert(0, str(Path(__file__).parents[1] / "speakers"))
from conversations import Voices

from hemi.audio import SAMPLE_RATE, Samples
from hemi.identity.voiceprint import SherpaEmbedder
from hemi.local_speech import MODELS, VOICE_MODEL

HERE = Path(__file__).parent
SITE = HERE.parents[1] / "src" / "hemi" / "site"
RUNTIME = HERE.parent / "speakers" / "node_modules" / "onnxruntime-web" / "dist"

STAND_IN_SPEECH = """
export class Tensor {
  constructor(type, data, dims) { this.type = type; this.data = data; this.dims = dims; }
}
export const AutoModel = { from_pretrained: async () => async ({ input, state }) => {
  let sum = 0;
  for (const sample of input.data) sum += sample * sample;
  return { stateN: state, output: { data: [Math.sqrt(sum / input.data.length) > 0.01 ? 1 : 0] } };
} };
export const pipeline = async () => async (samples) => (
  { text: `${(samples.length / 16000).toFixed(1)} seconds` }
);
"""


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, format: str, *args: object) -> None:
        pass


def save(path: Path, samples: Samples) -> None:
    with wave.open(str(path), "wb") as file:
        file.setnchannels(1)
        file.setsampwidth(2)
        file.setframerate(SAMPLE_RATE)
        file.writeframes((np.clip(samples, -1, 1) * 32767).astype("<i2").tobytes())


def chrome(play: Playwright, executable: str, profile: Path, microphone: Path) -> BrowserContext:
    context = play.chromium.launch_persistent_context(
        str(profile),
        executable_path=executable,
        args=[
            "--use-fake-ui-for-media-stream",
            "--use-fake-device-for-media-stream",
            f"--use-file-for-fake-audio-capture={microphone}%noloop",
        ],
    )

    def runtime(route: Route) -> None:
        name = route.request.url.rsplit("/", 1)[1]
        kind = "application/wasm" if name.endswith(".wasm") else "text/javascript"
        route.fulfill(path=str(RUNTIME / name), content_type=kind)

    context.route("https://cdn.jsdelivr.net/npm/onnxruntime-web@*/dist/*", runtime)
    context.route(
        "https://huggingface.co/csukuangfj/speaker-embedding-models/**",
        lambda route: route.fulfill(path=str(MODELS / VOICE_MODEL)),
    )
    context.route(
        "https://cdn.jsdelivr.net/npm/@huggingface/transformers@*",
        lambda route: route.fulfill(body=STAND_IN_SPEECH, content_type="text/javascript"),
    )
    return context


def main() -> None:
    voices = Voices(Path(sys.argv[1]), "train")
    executable = sys.argv[2] if len(sys.argv) > 2 else "/usr/bin/google-chrome"
    maya, guest = voices.speakers[3], voices.speakers[11]
    quiet = np.zeros(SAMPLE_RATE, dtype=np.float32)

    def said(who: str, which: int, room: str) -> Samples:
        return voices.clip(who, which, room, "none", "mc01") * 2

    sample = np.concatenate([quiet, said(maya, 0, "rm1"), said(maya, 0, "rm2"), quiet])
    hers, theirs = said(maya, 1, "rm3"), said(guest, 1, "rm3")
    half = len(hers) // 2, len(theirs) // 2
    pause = quiet[: SAMPLE_RATE // 4]
    parts = [quiet, theirs[: half[1]], pause, hers[: half[0]], pause, theirs[half[1] :], pause]
    talk = np.concatenate([*parts, hers[half[0] :], quiet, quiet])

    handler = functools.partial(Quiet, directory=str(SITE))
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    address = f"http://127.0.0.1:{server.server_port}/app.html"

    with tempfile.TemporaryDirectory() as name, sync_playwright() as play:
        folder = Path(name)
        save(folder / "sample.wav", sample)
        save(folder / "talk.wav", talk)

        # Maya gives a voice sample.
        context = chrome(play, executable, folder / "profile", folder / "sample.wav")
        page = context.pages[0]
        page.on("console", lambda message: print("  page:", message.text))
        page.goto(address)
        page.click("#voices")
        expect(page.locator("#voices-record")).to_be_disabled()
        page.fill("#voices-name", "Maya")
        page.check("#voices-agreed")
        page.click("#voices-record")
        expect(page.locator("#voices-note")).to_contain_text("knows Maya's voice", timeout=90_000)
        expect(page.locator("#voices-list li")).to_have_count(1)
        vector = page.evaluate(
            "import('./voiceprints.js').then(async (m) => Array.from((await m.people())[0].vector))"
        )
        python = SherpaEmbedder(MODELS / VOICE_MODEL).embed(sample)
        alike = float(np.asarray(vector, dtype=np.float32) @ python)
        print(f"Voice description in Chrome against Python, same recording: {alike:.3f} alike")
        assert alike > 0.8, "Chrome heard a different voice than Python did"
        raw = page.evaluate(
            """new Promise((resolve) => {
              const opening = indexedDB.open('hemi-voices');
              opening.onsuccess = () => {
                const all = opening.result.transaction('people').objectStore('people').getAll();
                all.onsuccess = () => resolve(JSON.stringify(all.result.map(Object.keys)));
              };
            })"""
        )
        assert "name" not in raw and "vector" not in raw, "the voiceprint is stored unencrypted"
        assert page.evaluate("JSON.stringify(localStorage)").count("Maya") == 0
        context.close()

        # Later, Maya and someone Hemi does not know talk in turns.
        context = chrome(play, executable, folder / "profile", folder / "talk.wav")
        page = context.pages[0]
        page.on("console", lambda message: print("  page:", message.text))
        page.goto(address)
        page.locator("#listen-big:visible, #mic:visible").first.click()
        page.click("#agree-yes")
        page.wait_for_timeout(len(talk) / SAMPLE_RATE * 1000 + 6000)
        page.locator("#listen-big:visible, #mic:visible").first.click()
        page.wait_for_function("document.querySelector('#app').dataset.state === 'idle'")
        page.wait_for_timeout(1500)
        lines = page.locator(".turn").evaluate_all(
            "(turns) => turns.map((t) => [t.querySelector('.turn-name')?.textContent, "
            "t.querySelector('.turn-text, p')?.textContent])"
        )
        for who, text in lines:
            print(f"  {who}: {text}")
        names = [who for who, _ in lines]
        assert "Maya" in names, "Maya was never named"
        assert any(who != "Maya" for who in names), "the unknown guest was named Maya"
        strangers = {who for who in names if who and who.startswith("Person ")}
        assert strangers, "the unknown guest was not told apart as a numbered person"

        # Deleting Maya deletes her voiceprint.
        page.click("#voices")
        page.click("#voices-list button")
        expect(page.locator("#voices-list li")).to_have_count(0)
        assert (
            page.evaluate("import('./voiceprints.js').then(async (m) => (await m.people()).length)")
            == 0
        )
        context.close()
    print("Voices work in Chrome.")


if __name__ == "__main__":
    main()
