"""Tries voice samples and speaker names in a real Chrome, with a recording as the microphone.

    cd evals/speakers && npm install
    uv run --with playwright python evals/site/voices.py VOICES_FOLDER [path/to/chrome]
        [--real] [--phone]

Chrome plays a WAV file into the page as if it were the microphone, so the real capture code,
the real voice model and the real storage all run. Two things are stand-ins, because the test
machine cannot download them: the speech detector listens for loudness, and the transcriber
writes how long each turn was instead of its words. The voices come from the public VOiCES
recordings and "Maya" is a made-up name for one of them.
"""

import functools
import http.server
import os
import subprocess
import sys
import tempfile
import threading
import time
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
# With --real nothing is a stand-in: Chrome downloads the real library and models.
REAL = "--real" in sys.argv
# With --phone the page believes it is on an iPhone, so it takes the lighter speech model.
PHONE = "--phone" in sys.argv
PHONE_BROWSER = (
    "Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 "
    "(KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1"
)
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


def renderer_memory() -> float:
    """Megabytes held by Chrome's page and worker processes, shared library pages included."""
    listing = subprocess.run(["ps", "-eo", "rss,args"], capture_output=True, text=True).stdout
    rows = [line.split(None, 1) for line in listing.splitlines() if "--type=renderer" in line]
    return sum(int(size) for size, _ in rows) / 1024


def chrome(play: Playwright, executable: str, profile: Path, microphone: Path) -> BrowserContext:
    proxy = os.environ.get("HTTPS_PROXY") if REAL else None
    context = play.chromium.launch_persistent_context(
        str(profile),
        executable_path=executable,
        proxy={"server": proxy, "bypass": "127.0.0.1"} if proxy else None,
        ignore_https_errors=bool(proxy),
        user_agent=PHONE_BROWSER if PHONE else None,
        args=[
            "--use-fake-ui-for-media-stream",
            "--use-fake-device-for-media-stream",
            f"--use-file-for-fake-audio-capture={microphone}%noloop",
        ],
    )

    if os.environ.get("HEMI_EARS"):
        context.add_init_script(f"localStorage.setItem('hemi-ears', '{os.environ['HEMI_EARS']}')")
    if REAL:
        return context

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
    paths = [a for a in sys.argv[2:] if not a.startswith("--")]
    executable = paths[0] if paths else "/usr/bin/google-chrome"
    maya, guest = voices.speakers[3], voices.speakers[11]
    quiet = np.zeros(SAMPLE_RATE, dtype=np.float32)

    def said(who: str, which: int, room: str) -> Samples:
        return voices.clip(who, which, room, "none", "mc01") * 2

    sample = np.concatenate([quiet, said(maya, 0, "rm1"), said(maya, 0, "rm2"), quiet])
    hers, theirs = said(maya, 1, "rm3"), said(guest, 1, "rm3")
    half = len(hers) // 2, len(theirs) // 2
    pause = quiet[: SAMPLE_RATE // 4]
    parts = [quiet, theirs[: half[1]], pause, hers[: half[0]], pause, theirs[half[1] :], pause]
    # The guest goes on for a while: Hemi offers to remember a voice only after ten seconds of it.
    more = [said(guest, 1, "rm1"), pause, said(guest, 1, "rm2"), pause]
    talk = np.concatenate([*parts, hers[half[0] :], pause, *more, quiet, quiet])
    later = np.concatenate(
        [quiet, said(guest, 0, "rm4"), pause, said(maya, 0, "rm4"), quiet, quiet]
    )
    if REAL:
        # The real models take a while to start, even once the browser has kept them.
        talk = np.concatenate([np.zeros(25 * SAMPLE_RATE, dtype=np.float32), talk])
        later = np.concatenate([np.zeros(25 * SAMPLE_RATE, dtype=np.float32), later])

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
        if REAL:
            # Fetch the real speech models now, so that the next page finds them kept.
            page.keyboard.press("Escape")
            began = time.monotonic()
            page.locator("#listen-big:visible, #hearing-stop:visible, #mic:visible").first.click()
            page.click("#agree-yes")
            page.wait_for_function(
                "document.querySelector('#app').dataset.state === 'listening'", timeout=600_000
            )
            print(f"The real models were ready after {time.monotonic() - began:.0f} seconds.")
            page.locator("#listen-big:visible, #hearing-stop:visible, #mic:visible").first.click()
            page.wait_for_function("document.querySelector('#app').dataset.state === 'idle'")
        vector = page.evaluate(
            "import('./voiceprints.js').then(async (m) => Array.from((await m.people())[0].vector))"
        )
        python = SherpaEmbedder(MODELS / VOICE_MODEL).embed(sample)
        alike = float(np.asarray(vector, dtype=np.float32) @ python)
        print(f"Voice description in Chrome against Python, same recording: {alike:.3f} alike")
        assert alike > 0.7, "Chrome heard a different voice than Python did"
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
        page.locator("#listen-big:visible, #hearing-stop:visible, #mic:visible").first.click()
        page.click("#agree-yes")
        most = 0.0
        until = time.monotonic() + len(talk) / SAMPLE_RATE + 6
        while time.monotonic() < until:
            page.wait_for_timeout(2000)
            most = max(most, renderer_memory())
        print(f"Most memory used by Chrome's page processes while listening: {most:.0f} MB")
        page.locator("#listen-big:visible, #hearing-stop:visible, #mic:visible").first.click()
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

        # The guest says yes afterwards, so Hemi remembers the voice it just heard.
        page.click("#voices")
        expect(page.locator("#voices-heard")).to_be_visible()
        expect(page.locator("#voices-heard-keep")).to_be_disabled()
        page.fill("#voices-heard-name", "Noor")
        page.check("#voices-heard-agreed")
        page.click("#voices-heard-keep")
        expect(page.locator("#voices-note")).to_contain_text("know Noor's voice", timeout=30_000)
        expect(page.locator("#voices-list li")).to_have_count(2)
        expect(page.locator("#voices-heard")).to_be_hidden()
        context.close()

        # In a later session Noor is named, from other words in another room.
        save(folder / "later.wav", later)
        context = chrome(play, executable, folder / "profile", folder / "later.wav")
        page = context.pages[0]
        page.goto(address)
        page.locator("#listen-big:visible, #hearing-stop:visible, #mic:visible").first.click()
        page.click("#agree-yes")
        page.wait_for_timeout(int(len(later) / SAMPLE_RATE * 1000) + 6000)
        page.locator("#listen-big:visible, #hearing-stop:visible, #mic:visible").first.click()
        page.wait_for_function("document.querySelector('#app').dataset.state === 'idle'")
        page.wait_for_timeout(1500)
        names = page.locator(".turn .turn-name").all_text_contents()
        print(f"  later session: {names}")
        assert "Noor" in names, "the remembered guest was not named in a later session"

        # Deleting a person deletes their voiceprint.
        page.click("#voices")
        page.click("#voices-list button")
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
